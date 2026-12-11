/* Hand-landmark inference off the main thread (classic worker: MediaPipe's wasm loader needs importScripts).
 *   main -> worker  {type:'init', base}                  worker -> main {type:'ready', delegate} | {type:'error', message}
 *   main -> worker  {type:'frame', bitmap, id, t}        worker -> main {type:'result', id, t, hands, inferMs}
 * The main thread never queues frames: it posts only when the previous result has come back (latest frame wins). */
let landmarker = null, lastTs = 0;
self.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    try {
      importScripts(`${data.base}mediapipe/vision_bundle.js`);          // defines the global `Vision`
      const fileset = await Vision.FilesetResolver.forVisionTasks(`${data.base}mediapipe/wasm`);
      const make = (delegate) => Vision.HandLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: `${data.base}models/hand_landmarker.task`, delegate },
        runningMode: 'VIDEO', numHands: 2,
        minHandDetectionConfidence: 0.6, minHandPresenceConfidence: 0.6, minTrackingConfidence: 0.6,
      });
      const first = data.delegate === 'CPU' ? 'CPU' : 'GPU', second = first === 'GPU' ? 'CPU' : 'GPU';
      let delegate = first;
      try { landmarker = await make(first); } catch { delegate = second; landmarker = await make(second); }
      self.postMessage({ type: 'ready', delegate });
    } catch (e) { self.postMessage({ type: 'error', message: String((e && e.message) || e) }); }
  } else if (data.type === 'frame') {
    const t0 = performance.now();
    let hands = [];
    try {
      const ts = Math.max(lastTs + 1, Math.round(data.t));              // MediaPipe needs strictly increasing timestamps
      lastTs = ts;
      const r = landmarker.detectForVideo(data.bitmap, ts);
      hands = (r.landmarks || []).map((landmarks, i) => ({
        landmarks, worldLandmarks: r.worldLandmarks[i], label: (r.handedness && r.handedness[i] && r.handedness[i][0] && r.handedness[i][0].categoryName) || '?',
        score: (r.handedness && r.handedness[i] && r.handedness[i][0] && r.handedness[i][0].score) || 0,
      }));
    } catch (e) { self.postMessage({ type: 'error', message: String((e && e.message) || e), fatal: false }); }
    if (data.bitmap.close) data.bitmap.close();
    self.postMessage({ type: 'result', id: data.id, t: data.t, hands, inferMs: performance.now() - t0 });
  }
};
