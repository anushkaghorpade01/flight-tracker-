import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';

/**
 * Webcam + MediaPipe Hand Landmarker, everything local.
 *
 * Inference runs in a Web Worker (falls back to the main thread if the worker can't start). Frames are never queued:
 * a new camera frame is only handed over when the previous result is back, so the hands the app reacts to are always
 * the newest ones the hardware could process. Each result carries the time its frame was captured (`t`), which the
 * gesture controller uses for all filtering/timing, so the worker's latency doesn't distort the maths.
 */
export class HandTracker {
  constructor({ video, base, onResult, useWorker = true, delegate = 'GPU' }) {
    Object.assign(this, { video, base, onResult, useWorker, delegate });
    this.mode = 'loading'; this.busy = false; this.id = 0;
    // stats: rolling 1 s windows + EMAs (ms)
    this.lastResultAt = performance.now();
    this.stats = { camHz: 0, trackHz: 0, inferMs: 0, bitmapMs: 0, e2eMs: 0, dropped: 0, mode: 'loading', delegate: '-' };
    this.w = { cam: 0, trk: 0, t0: performance.now() };
  }

  async start() {
    // Front camera by default (phones too). Ask for the best the device offers, then fall back to progressively plainer constraints:
    // some mobile browsers reject frameRate/size hints. The frame rate is never assumed: it is measured (stats.camHz) and the
    // negotiated settings are recorded (stats.camSettings).
    let stream, lastErr;
    for (const video of [{ width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 60 }, facingMode: 'user' }, { facingMode: 'user' }, true]) {
      try { stream = await navigator.mediaDevices.getUserMedia({ video, audio: false }); break; } catch (e) { lastErr = e; if (e?.name === 'NotAllowedError') throw e; }
    }
    if (!stream) throw lastErr;
    const st = stream.getVideoTracks()[0]?.getSettings?.() ?? {};
    this.stats.camSettings = { width: st.width, height: st.height, frameRate: st.frameRate, facingMode: st.facingMode, label: undefined };
    this.video.srcObject = stream;
    await this.video.play();
    if (this.useWorker && typeof Worker !== 'undefined' && typeof createImageBitmap === 'function') {
      try { await this.#startWorker(); } catch (e) { console.warn('Tracker worker unavailable, using main thread:', e); this.worker?.terminate(); this.worker = null; }
    }
    // A worker stuck on the CPU delegate is far too slow (a few Hz): try the main thread, where the GPU delegate may work.
    if (this.worker && this.stats.delegate === 'CPU' && this.delegate !== 'CPU') {
      const w = this.worker; this.worker = null;
      try { await this.#startMain(); if (this.stats.delegate === 'GPU') w.terminate(); else { this.landmarker?.close?.(); this.landmarker = null; this.worker = w; this.mode = 'worker'; this.stats.delegate = 'CPU'; } }
      catch { this.worker = w; this.mode = 'worker'; }
    }
    if (!this.worker && !this.landmarker) await this.#startMain();
    this.stats.mode = this.mode;
    this.#schedule();
  }

  #startWorker() {
    return new Promise((resolve, reject) => {
      const w = this.worker = new Worker(`${this.base}tracker.worker.js`);
      const timer = setTimeout(() => reject(new Error('worker init timeout')), 15000);
      w.onerror = (e) => { clearTimeout(timer); reject(new Error(e.message || 'worker error')); };
      w.onmessage = ({ data }) => {
        if (data.type === 'ready') { clearTimeout(timer); this.mode = 'worker'; this.stats.delegate = data.delegate; w.onmessage = (m) => this.#onWorker(m.data); resolve(); }
        else if (data.type === 'error') { clearTimeout(timer); reject(new Error(data.message)); }
      };
      w.postMessage({ type: 'init', base: new URL(this.base, location.href).href, delegate: this.delegate });
    });
  }

  async #startMain() {
    const fileset = await FilesetResolver.forVisionTasks(`${this.base}mediapipe/wasm`);
    const make = (delegate) => HandLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: `${this.base}models/hand_landmarker.task`, delegate }, runningMode: 'VIDEO', numHands: 2,
      minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6,
    });
    const first = this.delegate === 'CPU' ? 'CPU' : 'GPU';
    try { this.landmarker = await make(first); this.stats.delegate = first; } catch { const o = first === 'GPU' ? 'CPU' : 'GPU'; this.landmarker = await make(o); this.stats.delegate = o; }
    this.mode = 'main';
  }

  #schedule() {
    const v = this.video;
    if (v.requestVideoFrameCallback) v.requestVideoFrameCallback((now, meta) => this.#frame(now, meta));
    else setTimeout(() => this.#frame(performance.now(), null), 16);
  }

  #ema(k, v, a = 0.08) { this.stats[k] += (v - this.stats[k]) * a; }

  async #frame(now, meta) {
    this.#schedule();
    this.w.cam++;
    this.#tick();
    const v = this.video;
    if (v.readyState < 2 || !v.videoWidth) return;
    // capture time: the camera's own timestamp when the browser exposes it, else the callback time
    const t = performance.now();
    if (this.mode === 'worker') {
      if (this.busy) { if (this.pending) this.stats.dropped++; this.pending = t; return; }   // keep only the newest waiting frame (older ones are dropped)
      await this.#send(t);
    } else if (this.mode === 'main') {
      const t0 = performance.now();
      const r = this.landmarker.detectForVideo(v, t0);
      const hands = (r.landmarks || []).map((landmarks, i) => ({ landmarks, worldLandmarks: r.worldLandmarks[i], label: r.handedness?.[i]?.[0]?.categoryName ?? '?', score: r.handedness?.[i]?.[0]?.score ?? 0 }));
      const d = performance.now() - t0;
      this.#ema('inferMs', d); this.#deliver(hands, t, d);
    }
  }

  /** Send the video's current frame to the worker. */
  async #send(t) {
    this.busy = true; this.pending = null;
    const id = ++this.id, t0 = performance.now();
    try {
      const bitmap = await createImageBitmap(this.video, { resizeWidth: 640, resizeQuality: 'low' });
      this.#ema('bitmapMs', performance.now() - t0);
      this.worker.postMessage({ type: 'frame', bitmap, id, t }, [bitmap]);
    } catch { this.busy = false; }
  }

  #onWorker(d) {
    if (d.type === 'result') {
      this.busy = false;
      this.#ema('inferMs', d.inferMs); this.#deliver(d.hands, d.t, d.inferMs);
      // A newer camera frame arrived while this one was being processed: start on it right now instead of idling until the frame
      // after it (inference takes about one frame interval, so idling until the next callback lost ~25 % of the frames).
      if (this.pending && !this.busy) this.#send(this.pending);
    } else if (d.type === 'error') console.warn('tracker worker:', d.message);
  }

  #deliver(hands, t, inferMs) {
    this.w.trk++; this.lastResultAt = performance.now(); this.#tick();
    this.#ema('e2eMs', performance.now() - t);
    this.onResult({ hands, t, inferMs });
  }

  #tick() {
    const now = performance.now();
    if (now - this.w.t0 >= 1000) {
      const k = 1000 / (now - this.w.t0);
      this.stats.camHz = this.w.cam * k; this.stats.trackHz = this.w.trk * k;
      this.w.cam = this.w.trk = 0; this.w.t0 = now;
    }
  }
}
