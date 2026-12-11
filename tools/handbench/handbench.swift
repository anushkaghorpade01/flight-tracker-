// handbench: camera + Apple Vision hand-pose benchmark (research tool; not part of the app).
//   handbench formats                         list every capture device and its formats / max fps (no camera access needed)
//   handbench capture [secs] [WxH] [fps]      measure delivered frame rate and latency of the built-in camera only
//   handbench vision  [secs] [WxH] [fps]      + VNDetectHumanHandPoseRequest (2 hands) on the newest frame (older frames dropped)
//   handbench serve   [secs] [WxH] [fps]      vision + a local WebSocket server (ws://127.0.0.1:8765) streaming landmark JSON
import AVFoundation
import Vision
import Network
import Foundation

func now() -> Double { Double(DispatchTime.now().uptimeNanoseconds) / 1e6 }
func cpuSeconds() -> Double { var u = rusage(); getrusage(RUSAGE_SELF, &u); return Double(u.ru_utime.tv_sec + u.ru_stime.tv_sec) + Double(u.ru_utime.tv_usec + u.ru_stime.tv_usec) / 1e6 }
func dims(_ f: AVCaptureDevice.Format) -> (Int, Int) { let d = CMVideoFormatDescriptionGetDimensions(f.formatDescription); return (Int(d.width), Int(d.height)) }

let args = CommandLine.arguments
let mode = args.count > 1 ? args[1] : "formats"
let secs = args.count > 2 ? Double(args[2]) ?? 10 : 10
let want: (Int, Int)? = args.count > 3 ? { let p = args[3].split(separator: "x"); return p.count == 2 ? (Int(p[0])!, Int(p[1])!) : nil }() : nil
let wantFps: Double? = args.count > 4 ? Double(args[4]) : nil

let disc = AVCaptureDevice.DiscoverySession(deviceTypes: [.builtInWideAngleCamera, .external, .continuityCamera], mediaType: .video, position: .unspecified)
if mode == "formats" {
    for d in disc.devices {
        print("DEVICE \(d.localizedName)  [\(d.deviceType.rawValue)]")
        var seen = Set<String>()
        for f in d.formats {
            let (w, h) = dims(f); let mx = f.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
            let key = "\(w)x\(h)@\(Int(mx))"; if seen.contains(key) { continue }; seen.insert(key)
            print("   \(w)x\(h)  max \(Int(mx)) fps")
        }
    }
    exit(0)
}

guard let dev = disc.devices.first(where: { $0.deviceType == .builtInWideAngleCamera }) ?? disc.devices.first else { print("no camera"); exit(1) }
let sem = DispatchSemaphore(value: 0)
AVCaptureDevice.requestAccess(for: .video) { ok in if !ok { print("CAMERA ACCESS DENIED (grant it to your terminal app in System Settings > Privacy > Camera)"); exit(2) }; sem.signal() }
sem.wait()

// pick format: requested size, else highest fps then largest area
let fmts = dev.formats.filter { f in want == nil || { let (w, h) = dims(f); return w == want!.0 && h == want!.1 }() }
let best = fmts.max { a, b in
    let fa = a.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0, fb = b.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 0
    if fa != fb { return fa < fb }
    return dims(a).0 * dims(a).1 < dims(b).0 * dims(b).1
}!
let session = AVCaptureSession(); session.beginConfiguration()
// macOS has no input-priority preset: pick the session preset matching the requested size (the format follows it)
if let w = want { session.sessionPreset = w.0 <= 640 ? .vga640x480 : w.0 <= 1280 ? .hd1280x720 : .hd1920x1080 }
session.addInput(try! AVCaptureDeviceInput(device: dev))
try! dev.lockForConfiguration(); dev.activeFormat = best
let maxFps = best.videoSupportedFrameRateRanges.map { $0.maxFrameRate }.max() ?? 30
let fps = min(wantFps ?? maxFps, maxFps)
dev.activeVideoMinFrameDuration = CMTime(value: 1, timescale: CMTimeScale(fps)); dev.activeVideoMaxFrameDuration = CMTime(value: 1, timescale: CMTimeScale(fps))
dev.unlockForConfiguration()
let out = AVCaptureVideoDataOutput(); out.alwaysDiscardsLateVideoFrames = true
out.videoSettings = [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA]
let capQ = DispatchQueue(label: "cap"), visQ = DispatchQueue(label: "vision")
// ---- optional WebSocket server
var clients: [NWConnection] = []
let clientsLock = NSLock()
if mode == "serve" {
    let params = NWParameters.tcp; let ws = NWProtocolWebSocket.Options(); params.defaultProtocolStack.applicationProtocols.insert(ws, at: 0)
    let l = try! NWListener(using: params, on: 8765)
    l.newConnectionHandler = { c in c.start(queue: .global()); clientsLock.lock(); clients.append(c); clientsLock.unlock() }
    l.start(queue: .global())
}
class D: NSObject, AVCaptureVideoDataOutputSampleBufferDelegate {
    var bw = 0, bh = 0, frames = 0, results = 0, dropped = 0, busy = false, handsSeen = 0
    var inferSum = 0.0, e2eSum = 0.0, e2eMax = 0.0, inferMax = 0.0, gapMax = 0.0, lastFrame = 0.0
    let lock = NSLock()
    func captureOutput(_ o: AVCaptureOutput, didOutput sb: CMSampleBuffer, from c: AVCaptureConnection) {
        if bw == 0, let pb = CMSampleBufferGetImageBuffer(sb) { bw = CVPixelBufferGetWidth(pb); bh = CVPixelBufferGetHeight(pb) }
        let t = now(); frames += 1; if lastFrame > 0 { gapMax = max(gapMax, t - lastFrame) }; lastFrame = t
        // capture-to-callback latency from the sample's presentation timestamp (host clock)
        let pts = CMTimeGetSeconds(CMSampleBufferGetPresentationTimeStamp(sb)) * 1000
        let hostNow = CMTimeGetSeconds(CMClockGetTime(CMClockGetHostTimeClock())) * 1000
        let camLat = hostNow - pts
        if mode == "capture" { e2eSum += camLat; e2eMax = max(e2eMax, camLat); results += 1; return }
        lock.lock(); if busy { dropped += 1; lock.unlock(); return }; busy = true; lock.unlock()
        visQ.async {
            let t0 = now()
            let req = VNDetectHumanHandPoseRequest(); req.maximumHandCount = 2
            let h = VNImageRequestHandler(cmSampleBuffer: sb, orientation: .up, options: [:])
            try? h.perform([req])
            let t1 = now()
            let obs = req.results ?? []
            self.lock.lock(); self.busy = false; self.results += 1; self.handsSeen += obs.count
            self.inferSum += t1 - t0; self.inferMax = max(self.inferMax, t1 - t0)
            let lat = (t1 - t) + camLat; self.e2eSum += lat; self.e2eMax = max(self.e2eMax, lat); self.lock.unlock()
            if mode == "serve" {
                var hands: [[String: Any]] = []
                for o in obs {
                    guard let pts = try? o.recognizedPoints(.all) else { continue }
                    let order: [VNHumanHandPoseObservation.JointName] = [.wrist, .thumbCMC, .thumbMP, .thumbIP, .thumbTip, .indexMCP, .indexPIP, .indexDIP, .indexTip, .middleMCP, .middlePIP, .middleDIP, .middleTip, .ringMCP, .ringPIP, .ringDIP, .ringTip, .littleMCP, .littlePIP, .littleDIP, .littleTip]
                    hands.append(["side": o.chirality == .left ? "Left" : "Right", "pts": order.map { j in let p = pts[j]; return [p?.location.x ?? 0, 1 - (p?.location.y ?? 0), Double(p?.confidence ?? 0)] }])
                }
                let msg = try! JSONSerialization.data(withJSONObject: ["t": Date().timeIntervalSince1970 * 1000, "hands": hands])
                clientsLock.lock(); let cs = clients; clientsLock.unlock()
                for c in cs { let m = NWProtocolWebSocket.Metadata(opcode: .text); c.send(content: msg, contentContext: NWConnection.ContentContext(identifier: "m", metadata: [m]), completion: .idempotent) }
            }
        }
    }
}
let del = D(); out.setSampleBufferDelegate(del, queue: capQ); session.addOutput(out); session.commitConfiguration()
session.startRunning()
let (w, h) = dims(dev.activeFormat)
print("negotiated \(w)x\(h)  requested \(Int(fps)) fps (device max \(Int(maxFps)))  mode \(mode)")
let cpu0 = cpuSeconds(), t0 = now()
Thread.sleep(forTimeInterval: 1.5); del.frames = 0; del.results = 0; del.dropped = 0; del.inferSum = 0; del.e2eSum = 0; del.e2eMax = 0; del.inferMax = 0; del.gapMax = 0; del.handsSeen = 0
let cpuA = cpuSeconds(), tA = now()
Thread.sleep(forTimeInterval: secs)
let el = (now() - tA) / 1000, cpu = (cpuSeconds() - cpuA) / el
session.stopRunning()
let n = Double(max(1, del.results))
print("delivered buffers \(del.bw)x\(del.bh)")
print(String(format: "camera delivered %.1f fps | processed %.1f Hz | dropped %d | frame gap max %.0f ms", Double(del.frames) / el, Double(del.results) / el, del.dropped, del.gapMax))
print(String(format: "infer mean %.1f ms (max %.0f) | capture->result mean %.0f ms (max %.0f) | hands/result %.2f | process CPU %.0f%% of one core", del.inferSum / n, del.inferMax, del.e2eSum / n, del.e2eMax, Double(del.handsSeen) / n, cpu * 100))
_ = (cpu0, t0)
