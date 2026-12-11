import { OneEuro } from './filters.js';

// MediaPipe landmark indices
const WRIST = 0, THUMB_TIP = 4, INDEX_MCP = 5, INDEX_TIP = 8, MIDDLE_MCP = 9, MIDDLE_TIP = 12,
  RING_MCP = 13, RING_TIP = 16, PINKY_MCP = 17, PINKY_TIP = 20;
const TIPS = [INDEX_TIP, MIDDLE_TIP, RING_TIP, PINKY_TIP];
const MCPS = [INDEX_MCP, MIDDLE_MCP, RING_MCP, PINKY_MCP];
// Palm segments used for the depth estimate: wrist->each MCP, plus the knuckle row
const PALM_SEGS = [[0, 5], [0, 9], [0, 13], [0, 17], [5, 9], [9, 13], [13, 17], [5, 17]];

const sub3 = (a, b) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
/**
 * Hand chirality from the 3D landmarks alone (no classifier): which side of the palm plane the curled fingers bend towards, against the
 * handedness of the (index knuckle - wrist, pinky knuckle - wrist) frame. Returns a label in MediaPipe's own convention plus a strength
 * (curl, in palm lengths): near 0 for a flat hand, where chirality cannot be told from the skeleton.
 */
function chirality(wl) {
  const W = wl[0], a = sub3(wl[5], W), b = sub3(wl[17], W);
  const n = { x: a.y * b.z - a.z * b.y, y: a.z * b.x - a.x * b.z, z: a.x * b.y - a.y * b.x }, nl = Math.hypot(n.x, n.y, n.z) || 1e-9;
  let curl = 0;
  for (const [m, t] of [[9, 12], [13, 16], [17, 20]]) { const d = sub3(wl[t], wl[m]); curl += (d.x * n.x + d.y * n.y + d.z * n.z) / nl; }
  return { label: curl > 0 ? 'Right' : 'Left', s: Math.abs(curl) / (Math.hypot(wl[9].x - W.x, wl[9].y - W.y, wl[9].z - W.z) || 1e-9) };
}
/** Distance from point p to the segment a-b (3D). */
function segDist(p, a, b) {
  const ab = sub3(b, a), ap = sub3(p, a), L2 = ab.x * ab.x + ab.y * ab.y + ab.z * ab.z || 1e-9;
  const t = Math.min(1, Math.max(0, (ap.x * ab.x + ap.y * ab.y + ap.z * ab.z) / L2));
  return Math.hypot(p.x - (a.x + ab.x * t), p.y - (a.y + ab.y * t), p.z - (a.z + ab.z * t));
}
const dist3 = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
/** Angle (degrees) at joint b between segments b->a and b->c. */
function angleAt(a, b, c) {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  return (Math.acos(clamp(d / ((Math.hypot(...u) * Math.hypot(...v)) || 1e-6), -1, 1)) * 180) / Math.PI;
}

export const CFG = {
  // finger extension from 3D joint angles (PIP angle ~180 deg = straight finger), with hysteresis
  extEnterAngle: 155, extExitAngle: 135, extEnterRatio: 1.45, extExitRatio: 1.35,
  // thumb-index pinch (gap = thumb tip to index tip, in palm sizes). Separate enter/exit thresholds.
  // Pinch = thumb/index contact (nearest approach, hand-relative 3D, in palm sizes) AND the index held out from the palm (not curled
  // into a fist). It works with the other fingers extended or curled, at any wrist angle. Release needs sustained evidence.
  pinchEnter: 0.40, pinchExit: 0.56, idxOutEnter: 0.62, idxOutExit: 0.52, pinchReleaseMs: 100,
  // Which physical hand does what (anatomical sides): RIGHT hand navigates + repositions (two fingers), LEFT hand zooms (pinch) + resizes (two fingers).
  navSide: 'Right', zoomSide: 'Left',
  navMode: 'palm',          // 'palm' = open-palm drag (default), 'pinch' = pinch-and-drag. ?nav=pinch, key N toggles.
  palmSettleMs: 150, palmRelaxedReach: 1.3, palmAfterGestureMs: 400,   // open-palm navigation: stability before it engages, finger reach for a relaxed palm, guard after reposition
  holdRadius: 0.2, minHeldScore: 0.4,   // a held pinch follows the detection nearest its last wrist position (video heights) if its score is at least this
  pauseHoldMs: 1200,         // a held pinch survives unreliable tracking (low confidence, brief occlusion, out of frame) this long, paused
  anchorWrist: 0.9,        // navigation anchor weight on the wrist landmark (rest: knuckle centroid)
  // thumbs-up (answer confirmation): thumb sticking out of a closed hand. Measured on 2,097 real frames (fists, pinches, open and relaxed
  // hands): with the four fingers curled (reach < 1.45) the thumb tip was never further than 0.64 palm lengths from the index knuckle in a
  // fist, and no real frame passed this whole rule. A human thumbs-up is expected around 0.75-1.0 there. Orientation independent
  // (distances only), no new model. Tune with the debug overlay's thumb-out value and a recorded export if a real thumbs-up is missed.
  thumbOutEnter: 0.78, thumbOutExit: 0.66, thumbReachMin: 1.25, thumbTipTipMin: 0.85, thumbFingerReachMax: 1.45,
  confirmSide: 'Right',     // thumbs-up confirms with this anatomical hand
  tipTouch: 0.30, idxOutFloor: 0.34,   // thumb and index tips touching (palm sizes) and the index not fully into the palm => a pinch, never a fist
  rearmPinchMs: 350,        // after a fist lock, a clean sustained pinch re-arms interaction by itself (no need to open the hand first)
  pinchIndexReach: 1.2,
  pinchEnterMs: 40,         // pinch must hold this long before it activates (release is immediate)
  pinchSettleMs: 80,       // after activation, wait before taking the movement/depth baseline (closing the fingers moves landmarks)
  // handedness
  minHandScore: 0.75,       // handedness confidence below this => uncertain => hand ignored
  handAgeMs: 200,           // a newly (re)identified hand must be seen this long before it may act
  handGapMs: 150,           // a hand missing this long loses its interaction
  // THE single handedness correction. MediaPipe labels a hand assuming a selfie-mirrored image. On this setup the frames it receives are
  // already selfie-mirrored (measured: its label agrees with the hand's own 3D chirality in 99.9 % of curled-hand frames, and the page text
  // in the video reads normally once CSS-mirrored), so its label IS the anatomical hand: no inversion. Flip with ?handedness=swap or key H.
  swapHandedness: false,
  geomStrong: 0.6,          // chirality from curled fingers is trusted over the label above this strength (palm sizes)
  trackGapMs: 300, trackRadius: 0.3, labelPenalty: 0.12, flipFrames: 8,   // identity continuity: a hand keeps its identity unless contradicted for this many frames
  flipRadius: 0.25, flipQuarantineMs: 1000,   // identity continuity (video heights / ms)
  edgeMargin: 0.01,         // palm landmarks this close to the frame edge => unreliable
  // right hand: navigation
  axisLock: 0.012, axisLockMax: 0.06, axisSwitch: 0.06, axisSwitchRatio: 1.2, axisLeakS: 0.6,   // video heights
  navDeadzone: 0.0015,      // sub-threshold hand motion is accumulated, not applied (jitter)
  jumpMax: 0.2,             // per-frame palm jump (video heights) treated as a tracking glitch
  // left hand: zoom from relative palm depth
  zoomMin: 1, zoomMax: 24,
  depthRange: 3.0,          // moving the hand this many times closer spans the whole zoom range
  edgeThreshold: 0.22,      // ln(palm scale) travel of a *fresh* pinch begun at a zoom limit => enter / leave street view
  depthDead: 0.025,         // dead zone in ln(scale)
  scaleJump: 0.35,          // per-frame |ln scale| jump treated as a tracking glitch
  // left hand: physical resize = index + middle extended (others curled), the whole hand moves up (enlarge) / down (shrink)
  sizeMin: 0.3, sizeMax: 6, sizeGain: 4,   // limits; ln(size) change per video height of vertical hand travel
  sizeDeadzone: 0.003, sizeStableMs: 140,    // travel below this is ignored (hand tremor); the two-finger pose must be steady this long to start
  fistGuardMs: 900,                    // no resize / reposition may start this soon after a fist (opening a fist passes through odd shapes)
  // right hand: reposition (index + middle extended, others curled): relative palm displacement drags the Earth
  moveStableMs: 140, moveDeadzone: 0.0015, moveGain: 1.2,
  // universal lock + summon
  fistStableMs: 90, postLockMs: 600, summonHoldMs: 500, modeStableMs: 140,
  fistIndexReach: 1.3,
};

/**
 * Per-hand measurements with independent smoothing filters.
 * Palm position and palm depth use separate filters, and nothing is shared between hands.
 */
class HandChannel {
  constructor(side) {
    this.side = side;
    this.f = {
      gap: new OneEuro({ minCutoff: 1.5, beta: 3 }),
      ax: new OneEuro({ minCutoff: 1.2, beta: 60, dCutoff: 1.5 }), ay: new OneEuro({ minCutoff: 1.2, beta: 60, dCutoff: 1.5 }),   // palm position: heavy smoothing at rest, almost none when moving
      as: new OneEuro({ minCutoff: 0.6, beta: 2 }),
      scale: new OneEuro({ minCutoff: 1.2, beta: 10 }),    // ln(palm scale): depth
      px: new OneEuro({ minCutoff: 1.2, beta: 60, dCutoff: 1.5 }), py: new OneEuro({ minCutoff: 1.2, beta: 60, dCutoff: 1.5 }),   // palm centre (open-palm navigation)
    };
    this.reset();
  }
  reset() {
    Object.values(this.f).forEach((f) => f.reset());
    this.ext = [false, false, false, false];
    this.pinchRaw = false; this.relSince = null; this.pinch = false; this.pinchSince = null; this.pinchOpenSince = null;
    this.relaxed = false; this.thumbsRaw = false; this.lastTwoT = -1e9; this.sizeBlockUntil = 0; this.flipVotes = 0;
    this.armed = true; this.born = -1e9; this.lastT = -1e9; this.lastScale = null; this.scaleJumps = 0;
    this.clearGesture();
  }
  /** Forget movement/depth baselines (new pinch, lock, lost hand): the next pinch measures from scratch. */
  clearGesture() { this.palmActive = false; this.palmSince = null; this.nav = null; this.zoomBase = null; this.settled = false; this.sizing = null; this.mv = null; this.twoSince = null; this.moving = false; }

  measure(lm, wl, aspect, t) {
    if (t - this.lastT > CFG.handGapMs) { const b = this.armed; this.reset(); this.armed = b; this.born = t; }
    this.lastT = t;

    // --- finger states (3D angles + reach, hysteresis) -> poses
    const ratio = (tip, mcp) => dist3(wl[tip], wl[WRIST]) / dist3(wl[mcp], wl[WRIST]);
    const r = TIPS.map((tip, i) => ratio(tip, MCPS[i]));
    const angles = MCPS.map((mcp) => Math.min(angleAt(wl[mcp], wl[mcp + 1], wl[mcp + 2]), angleAt(wl[mcp + 1], wl[mcp + 2], wl[mcp + 3]) + 20));
    this.ext = this.ext.map((was, i) => was
      ? angles[i] > CFG.extExitAngle && r[i] > CFG.extExitRatio
      : angles[i] > CFG.extEnterAngle && r[i] > CFG.extEnterRatio);
    const [index, middle, ring, pinky] = this.ext;
    const others = [middle, ring, pinky].filter(Boolean).length;
    const size = dist3(wl[MIDDLE_MCP], wl[WRIST]) || 1e-3;       // palm size: makes the pinch gap distance-invariant
    // contact: nearest approach between the thumb tip and the index fingertip *segments* (tolerates an imprecise tip landmark),
    // or between the index tip and the thumb's last segment. Metric world landmarks, normalised by palm size => scale/rotation invariant.
    const pc = { x: 0, y: 0, z: 0 };
    for (const i of [WRIST, ...MCPS]) { pc.x += wl[i].x / 5; pc.y += wl[i].y / 5; pc.z += wl[i].z / 5; }
    const contactRaw = Math.min(
      dist3(wl[THUMB_TIP], wl[INDEX_TIP]), segDist(wl[THUMB_TIP], wl[7], wl[INDEX_TIP]),
      1.15 * segDist(wl[THUMB_TIP], wl[6], wl[7]), segDist(wl[INDEX_TIP], wl[3], wl[THUMB_TIP])) / size;
    const gap = Math.exp(this.f.gap.filter(Math.log(Math.max(contactRaw, 0.02)), t));
    // index "out": mean distance of the index tip and DIP joint from the palm centre. A fist presses them into the palm.
    const indexOut = (dist3(wl[INDEX_TIP], pc) + dist3(wl[7], pc)) / 2 / size;
    // True fingertip-to-fingertip distance. In a real pinch the tips touch (0.1-0.3 palm sizes in recorded sessions); in a fist the thumb
    // lies across the fingers and the tips are far apart (0.5-0.75). So touching tips are never a fist, however deep the index is curled.
    const tipTip = dist3(wl[THUMB_TIP], wl[INDEX_TIP]) / size, tipsTouch = tipTip < CFG.tipTouch && indexOut > CFG.idxOutFloor;

    // Pinch with separate enter / exit thresholds; the index must not be fully curled (that is a fist)
    let pinchWhy = '';
    if (this.pinchRaw) {
      if (indexOut < CFG.idxOutExit && !tipsTouch) { this.pinchRaw = false; this.relSince = null; pinchWhy = `index curled into palm (${indexOut.toFixed(2)}): fist`; }   // deliberate curl: immediate
      else if (gap > CFG.pinchExit) {                                  // contact lost: needs sustained evidence (occlusion / jitter)
        this.relSince ??= t;
        if (t - this.relSince >= CFG.pinchReleaseMs) { this.pinchRaw = false; this.relSince = null; pinchWhy = `released: contact ${gap.toFixed(2)} > ${CFG.pinchExit}`; }
        else pinchWhy = `holding through contact loss (${gap.toFixed(2)})`;
      } else this.relSince = null;
    } else {
      this.relSince = null;
      if (gap >= CFG.pinchEnter) pinchWhy = `thumb-index contact ${gap.toFixed(2)} >= ${CFG.pinchEnter}`;
      else if (indexOut <= CFG.idxOutEnter && !tipsTouch) pinchWhy = `index curled into palm (${indexOut.toFixed(2)} <= ${CFG.idxOutEnter}): fist-like`;
      else this.pinchRaw = true;
    }
    // thumbs-up: all four fingers curled and the thumb clearly out of the fist, not touching the index (a pinch) and not folded over it (a fist)
    const thumbOut = dist3(wl[THUMB_TIP], wl[5]) / size, thumbReach = dist3(wl[THUMB_TIP], wl[WRIST]) / size, reachMax = Math.max(...r);
    this.thumbsRaw = reachMax < CFG.thumbFingerReachMax && thumbReach > CFG.thumbReachMin && tipTip > CFG.thumbTipTipMin
      && (this.thumbsRaw ? thumbOut > CFG.thumbOutExit : thumbOut > CFG.thumbOutEnter);
    let pose = 'none';
    if (this.thumbsRaw) pose = 'thumbs';
    else if (this.pinchRaw) pose = 'pinch';
    else if (index && middle && !ring && !pinky) pose = 'two';
    else if (!index && others === 0 && r[0] < CFG.fistIndexReach) pose = 'fist';
    else if (index && others >= 2) pose = 'palm';

    // open palm for navigation: a clean 'palm' pose, or relaxed fingers (not straight, not spread): at least three fingers clearly
    // reaching out from the palm and nothing else (pinch / two fingers / fist all have their own poses and win first)
    const reaching = r.filter((v) => v > (this.relaxed ? CFG.palmRelaxedReach - 0.1 : CFG.palmRelaxedReach)).length;
    this.relaxed = reaching >= 3;
    const palmNav = pose === 'palm' || (pose === 'none' && this.relaxed);

    // --- palm position (wrist + 4 MCPs: stable, unaffected by finger motion)
    const ids = [WRIST, ...MCPS];
    const mcx = MCPS.reduce((n, i) => n + lm[i].x, 0) / 4, mcy = MCPS.reduce((n, i) => n + lm[i].y, 0) / 4;
    // Navigation anchor: mostly the wrist (75 %) plus the knuckle centroid. Rotating the wrist about itself barely moves the anchor
    // (fingers and knuckles swing, the wrist does not); moving the forearm/hand still moves it 1:1.
    const ax = CFG.anchorWrist * lm[WRIST].x + (1 - CFG.anchorWrist) * mcx, ay = CFG.anchorWrist * lm[WRIST].y + (1 - CFG.anchorWrist) * mcy;
    // palm centre (mean of the wrist and the 4 knuckles): what open-palm navigation tracks, never the fingertips
    const pcx = ids.reduce((n, i) => n + lm[i].x, 0) / ids.length, pcy = ids.reduce((n, i) => n + lm[i].y, 0) / ids.length;
    const palmPos = { x: (1 - this.f.px.filter(pcx, t)) * aspect, y: this.f.py.filter(pcy, t) };
    const palmLen = Math.hypot((mcx - lm[WRIST].x) * aspect, mcy - lm[WRIST].y);
    const anchor = { x: this.f.ax.filter(ax, t), y: this.f.ay.filter(ay, t), size: this.f.as.filter(palmLen, t), valid: true };

    // --- relative depth from apparent palm size, compensated for hand orientation.
    // For each palm segment: image length Li (video heights) and the length Lw of its projection on the image plane
    // taken from the metric world landmarks. Li = f * Lw / depth for every segment regardless of foreshortening, so
    // sum(Li)/sum(Lw) ~ f/depth. Only world x/y are used: MediaPipe's relative z is not trusted for depth.
    let li = 0, lw = 0, l3 = 0;
    for (const [a, b] of PALM_SEGS) {
      li += Math.hypot((lm[a].x - lm[b].x) * aspect, lm[a].y - lm[b].y);
      lw += Math.hypot(wl[a].x - wl[b].x, wl[a].y - wl[b].y);
      l3 += dist3(wl[a], wl[b]);
    }
    const lnRaw = Math.log(Math.max(li / Math.max(lw, 1e-4), 1e-3));
    let skipScale = false;
    if (this.lastScale !== null && Math.abs(lnRaw - this.lastScale) > CFG.scaleJump) {
      if (++this.scaleJumps < 3) skipScale = true; else { this.f.scale.reset(); this.scaleJumps = 0; }
    } else this.scaleJumps = 0;
    if (!skipScale) this.lastScale = lnRaw;
    const lnScale = skipScale ? (this.lnScale ?? lnRaw) : this.f.scale.filter(lnRaw, t);
    this.lnScale = lnScale;

    // The knuckles must be inside the frame. The wrist often is not (big hand close to the camera, forearm out of shot); MediaPipe still
    // places it by extrapolation, so it only has to be roughly near the frame, not inside it.
    // held pinches only need the hand roughly in view (knuckle centroid and wrist), so a big hand brushing the frame edge is not "lost"
    const nearFrame = mcx > -0.05 && mcx < 1.05 && mcy > -0.05 && mcy < 1.05 && lm[WRIST].x > -0.3 && lm[WRIST].x < 1.3 && lm[WRIST].y > -0.3 && lm[WRIST].y < 1.3;
    const inFrame = MCPS.every((i) => lm[i].x > CFG.edgeMargin && lm[i].x < 1 - CFG.edgeMargin && lm[i].y > CFG.edgeMargin && lm[i].y < 1 - CFG.edgeMargin)
      && lm[WRIST].x > -0.3 && lm[WRIST].x < 1.3 && lm[WRIST].y > -0.3 && lm[WRIST].y < 1.3;
    return {
      pose, thumbOut, palmNav, palmPos, anchor, gap, lnScale, inFrame, nearFrame, skipScale, indexOut, tipTip, pinchWhy,
      palmPx: li / PALM_SEGS.length,            // mean apparent segment length (video heights): "palm scale"
      foreshorten: lw / Math.max(l3, 1e-4),     // 1 = palm square to the camera, ->0 = edge on
      pos: { x: (1 - anchor.x) * aspect, y: anchor.y },   // mirrored, aspect-corrected video-height units
    };
  }
}

/**
 * Gesture controller: dedicated hands.
 *   RIGHT hand  open palm drag (or pinch drag, CFG.navMode) -> geographic navigation (one axis at a time)
 *   RIGHT hand  index + middle extended, others curled, move -> reposition the Earth on screen (relative displacement)
 *   LEFT hand   thumb-index pinch + push/pull               -> geographic zoom (relative palm depth)
 *   LEFT hand   index + middle extended, others curled, move up/down -> physical size (vertical travel only)
 *   (CFG.navSide / CFG.zoomSide)
 *   either hand  open palm (held)             -> summon
 *   either hand  fist                         -> lock everything; a fresh pinch is needed to resume
 * Hands are keyed by anatomical side. A hand whose identity is uncertain is ignored (never given to the other hand).
 *
 *   state: idle -> follow (Earth settling above the palm) -> active <-> locked
 */
export class GestureController {
  constructor({ aspect = 16 / 9 } = {}) {
    this.aspect = aspect;
    this.state = 'idle';
    this.handVisible = false;
    this.sideByHand = new Map();          // detection -> anatomical side, as decided by #identify (for the overlay)
    this.targets = { zoom: 1, size: 1 };
    this.anchor = { x: 0.5, y: 0.5, size: 0.15, valid: false };
    this.move = { dx: 0, dy: 0 };         // pending reposition displacement (same units as nav)
    this.lastFistT = -1e9; this.inputT = 0;   // capture time of the newest frame that produced motion (latency probe)
    this.nav = { dx: 0, dy: 0 };          // pending navigation displacement (mirrored video-height units: +x screen right, +y screen down)
    this.locked = false;                  // one-shot: a fist just locked everything
    this.channels = { Left: new HandChannel('Left'), Right: new HandChannel('Right') };
    this.info = { Left: this.#blankInfo(), Right: this.#blankInfo() };
    this.palmSince = null; this.fistSince = null; this.blockUntil = 0;
    this.palmPose = false;
    this.ctx = { mode: 'earth', canEnter: false };   // set by the app: what an edge gesture would do
    this.edge = null;
  }
  #blankInfo() { return { seen: false, uncertain: false, raw: '-', score: 0, pinch: false, engaged: false, via: '-', geo: '-', conflict: false, paused: false, contact: 0, indexOut: 0, thumbOut: 0, why: '', pose: 'none', active: false, mode: null, gap: 0, dx: 0, dy: 0, axis: null, depth: 1, scale: 0, fore: 0 }; }

  get summoned() { return this.state !== 'idle'; }
  get following() { return this.state === 'follow' && this.handVisible && this.palmPose; }
  get interaction() {
    if (this.state === 'idle') return 'idle';
    if (this.state === 'locked') return 'locked (pinch to resume)';
    const L = this.info.Left, R = this.info.Right;
    const parts = [R.active && 'navigate', L.mode === 'resize' && 'resize', R.mode === 'move' && 'reposition', L.mode === 'zoom' && L.active && 'zoom'].filter(Boolean);
    return parts.length ? parts.join(' + ') : this.state === 'follow' ? 'summoning' : 'ready';
  }

  summonNow() { if (this.state === 'idle') this.state = 'active'; }
  /** The summon animation is over: the Earth stays where it is from now on. */
  settle() { if (this.state === 'follow') this.state = 'active'; }
  unlock() { if (this.state === 'locked') this.state = 'active'; }
  consumeLock() { const l = this.locked; this.locked = false; return l; }
  consumeEdge() { const e = this.edge; this.edge = null; return e; }
  consumeMove() { const n = this.move; this.move = { dx: 0, dy: 0 }; return n; }
  consumeNav() { const n = this.nav; this.nav = { dx: 0, dy: 0 }; return n; }

  /** Stop everything in flight (mode / mapping changed). */
  cancelAll() { this.#cancelAll(); }
  #cancelAll() {
    this.nav = { dx: 0, dy: 0 }; this.move = { dx: 0, dy: 0 }; this.edge = null;
    for (const ch of Object.values(this.channels)) { ch.clearGesture(); ch.pinch = false; ch.pinchSince = null; }
    for (const s of ['Left', 'Right']) Object.assign(this.info[s], { active: false, dx: 0, dy: 0, axis: null, depth: 1 });
  }

  #lock(t) {
    this.#cancelAll();
    for (const ch of Object.values(this.channels)) ch.armed = false;   // each hand must open its pinch again
    this.state = 'locked'; this.locked = true;
    this.blockUntil = t + CFG.postLockMs;
  }

  /** No hands visible: stop everything that was in flight. The Earth stays where it is. */
  lost() {
    this.handVisible = false; this.anchor.valid = false; this.palmPose = false;
    this.palmSince = this.fistSince = null;
    this.#cancelAll();
    for (const s of ['Left', 'Right']) this.info[s] = this.#blankInfo();
    Object.values(this.channels).forEach((c) => { const a = c.armed; c.reset(); c.armed = a; });
  }

  /** The single point where MediaPipe's handedness becomes the anatomical hand (see CFG.swapHandedness). */
  sideOf(label) {
    if (label !== 'Left' && label !== 'Right') return null;
    return CFG.swapHandedness ? (label === 'Left' ? 'Right' : 'Left') : label;
  }

  /**
   * Hand identity. Three independent sources, in order of trust:
   *  1. continuity: a detection near where an active hand's track was a moment ago IS that hand (survives crossing and wrist rotation,
   *     which make MediaPipe's label flicker); the label only wins after contradicting it for CFG.flipFrames frames in a row;
   *  2. chirality measured from the hand's own 3D landmarks when the fingers are curled (rotation invariant);
   *  3. MediaPipe's classifier label, corrected once by sideOf().
   * Never by screen position. A hand that cannot be identified is 'uncertain': the interaction pauses, nothing is reassigned.
   */
  #identify(hands, t) {
    const out = hands.slice(0, 2).map((h) => {
      const label = this.sideOf(h.label), geo = chirality(h.worldLandmarks), geoSide = geo.s >= CFG.geomStrong ? this.sideOf(geo.label) : null;
      const score = h.score ?? 1;
      const conflict = !!(label && geoSide && label !== geoSide);
      const cand = geoSide ?? label, src = geoSide ? 'geometry' : 'label';
      // a label/geometry conflict with no other evidence = not identifiable. Low label score likewise (unless geometry vouches for it).
      const weak = !cand || (!geoSide && score < CFG.minHandScore);
      return { h, side: cand, label, geoSide, src, uncertain: weak || conflict, conflict, raw: h.label, score };
    });
    // --- continuity against the tracks of the two channels
    const tracks = ['Left', 'Right'].filter((sd) => { const ch = this.channels[sd]; return ch.lastWrist && t - ch.lastT <= CFG.trackGapMs; });
    const dist = (o, sd) => { const w = o.h.landmarks[0], c = this.channels[sd].lastWrist; return Math.hypot((w.x - c.x) * this.aspect, w.y - c.y); };
    if (tracks.length && out.length) {
      let best = null;
      const options = [];
      if (out.length === 1) for (const sd of tracks) options.push([[sd]]);
      else { options.push([['Left', 'Right']], [['Right', 'Left']]); for (const sd of tracks) { options.push([[sd, null]], [[null, sd]]); } }
      for (const [assign] of options) {
        let cost = 0, used = 0;
        out.forEach((o, i) => { const sd = assign[i]; if (!sd) { cost += 0.5; return; } const hasTrack = tracks.includes(sd); const d = hasTrack ? dist(o, sd) : 0.5; used += hasTrack ? 1 : 0; cost += Math.min(d, 0.6) + (o.side && o.side !== sd && !o.uncertain ? CFG.labelPenalty : 0); });
        if (!used) continue;
        if (!best || cost < best.cost) best = { cost, assign };
      }
      if (best) out.forEach((o, i) => {
        const sd = best.assign[i]; if (!sd || !tracks.includes(sd) || dist(o, sd) > CFG.trackRadius) return;
        const ch = this.channels[sd];
        if (o.side && o.side !== sd && !o.uncertain) ch.flipVotes++; else ch.flipVotes = 0;       // evidence says otherwise, still follow the track
        if (ch.flipVotes < CFG.flipFrames) { o.side = sd; o.uncertain = false; o.src = 'track'; }
        else { ch.flipVotes = 0; o.src = o.geoSide ? 'geometry' : 'label'; }                          // sustained contradiction: take the evidence
      });
    }
    // two detections on the same side and nothing to separate them: not identifiable
    if (out.length === 2 && out[0].side === out[1].side) {
      const [a, b] = out;
      if (a.src === 'geometry' && b.src !== 'geometry') { b.side = b.side === 'Left' ? 'Right' : 'Left'; b.uncertain = true; }
      else if (b.src === 'geometry' && a.src !== 'geometry') { a.side = a.side === 'Left' ? 'Right' : 'Left'; a.uncertain = true; }
      else out.forEach((o) => { o.uncertain = true; });
    }
    return out;
  }

  /** Feed one *new* camera frame (0–2 hands). */
  update(hands, t) {
    this.handVisible = hands.length > 0;
    const ids = this.#identify(hands, t);
    this.sideByHand = new Map(ids.map((o) => [o.h, o.side])); this.lastIds = ids;
    for (const s of ['Left', 'Right']) Object.assign(this.info[s], { seen: false, uncertain: false });

    const live = [];
    for (const { h, side, uncertain, src, geoSide, conflict } of ids) {
      if (!side) continue;
      const inf = this.info[side];
      const ch = this.channels[side], other = this.channels[side === 'Left' ? 'Right' : 'Left'];
      // (identity continuity, label flips and crossing hands are resolved in #identify)
      const wrist = h.landmarks[0], quarantined = false;
      ch.lastWrist = { x: wrist.x, y: wrist.y };
      Object.assign(inf, { seen: true, uncertain: uncertain || quarantined, raw: h.label, score: h.score ?? 1, via: src, geo: geoSide ?? '-', conflict });
      if (uncertain || quarantined) {                                   // pause, never reassign
        if (quarantined) ch.lastT = t;
        if (ch.pinch && !quarantined) {                                 // a held pinch survives unreliable tracking, paused (no movement)
          ch.paused ??= t; ch.lastT = t; inf.active = false; inf.paused = true; inf.why = `paused: tracking unreliable (score ${(h.score ?? 0).toFixed(2)})`;
          if (t - ch.paused > CFG.pauseHoldMs) { ch.clearGesture(); ch.pinch = false; ch.pinchSince = null; ch.paused = null; }
          continue;
        }
        ch.clearGesture(); ch.pinch = false; ch.pinchSince = null; ch.paused = null; inf.active = false; continue;
      }
      const m = ch.measure(h.landmarks, h.worldLandmarks, this.aspect, t);
      live.push({ side, ch, m });
    }
    // a hand that disappeared (while the other is still tracked) loses its interaction
    for (const s of ['Left', 'Right']) {
      const ch = this.channels[s];
      if (!live.some((x) => x.side === s) && t - ch.lastT > CFG.handGapMs) {
        const a = ch.armed; ch.reset(); ch.armed = a; Object.assign(this.info[s], { active: false, dx: 0, dy: 0, axis: null, pinch: false });
      }
    }

    // ---- palm anchor / summon (either hand)
    const palmHand = live.find((x) => x.m.pose === 'palm');
    this.palmPose = !!palmHand;
    if (palmHand) this.anchor = palmHand.m.anchor;
    this.anchor.valid = !!palmHand || this.anchor.valid;

    // ---- fist (either hand) locks everything
    const fist = live.some((x) => x.m.pose === 'fist');
    if (fist) this.lastFistT = t;
    if (fist) {
      this.fistSince ??= t;
      if (t - this.fistSince >= CFG.fistStableMs && this.state !== 'idle') {
        if (this.state !== 'locked') this.#lock(t);
        this.blockUntil = Math.max(this.blockUntil, t + CFG.postLockMs);
      }
    } else this.fistSince = null;

    if (this.state === 'idle') {
      if (palmHand) { this.palmSince ??= t; if (t - this.palmSince >= CFG.summonHoldMs) this.state = 'follow'; } else this.palmSince = null;
      this.#fillInfo(live);
      return;
    }
    if (fist || t < this.blockUntil) { this.#cancelPending(live); this.#fillInfo(live); return; }
    if (this.state === 'follow') { this.#fillInfo(live); return; }   // pinch gestures wait until the Earth has settled

    // ---- per-hand pinch state machines
    for (const { side, ch, m } of live) {
      const usable = ch.pinch ? m.nearFrame : m.inFrame;
      if (ch.pinch && !usable) {                                         // hand leaving the frame: pause, resume without a jump
        ch.paused ??= t; this.info[side].paused = true;
        if (t - ch.paused > CFG.pauseHoldMs) { ch.clearGesture(); ch.pinch = false; ch.pinchSince = null; ch.paused = null; }
        continue;
      }
      if (ch.paused != null) {                                           // tracking is reliable again
        const wasPaused = t - ch.paused <= CFG.pauseHoldMs; ch.paused = null;
        if (ch.pinch && ch.settled && m.pose === 'pinch' && wasPaused) {  // resume: re-baseline at the current position/depth
          if (ch.nav) { ch.nav.last = m.pos; ch.nav.lastT = t; ch.nav.cum = { x: 0, y: 0 }; ch.nav.sub = 0; if (ch.nav.axis) { ch.nav.par = ch.nav.perp = 0; } }
          if (ch.zoomBase) ch.zoomBase = { ln: m.lnScale, zoom: this.targets.zoom };
          ch.edgeBase = m.lnScale;
          continue;
        }
        // not (yet) a clean pinch pose: carry on through the normal flow, whose release rules decide (no extra drop here)
      }
      if (!ch.armed) {                                  // after a lock: wait for an open (un-pinched) hand
        if (m.pose === 'palm' || m.pose === 'none') { ch.pinchOpenSince ??= t; if (t - ch.pinchOpenSince >= 100) ch.armed = true; } else ch.pinchOpenSince = null;
        // A deliberate pinch right after a fist is a fresh gesture too: opening the fist passes through pinch-like shapes for ~100-200 ms,
        // a real pinch stays for longer, and not within the fist guard time.
        if (m.pose === 'pinch' && m.tipTip < CFG.tipTouch && t - this.lastFistT > CFG.fistGuardMs) { ch.rearmSince ??= t; if (t - ch.rearmSince >= CFG.rearmPinchMs) { ch.armed = true; ch.rearmSince = null; } } else ch.rearmSince = null;
        if (!ch.armed) { ch.pinch = false; ch.clearGesture(); continue; }
        ch.pinchSince = null;
      }
      if (side === CFG.zoomSide && this.#sizeMode(ch, m, t, usable)) continue;
      if (side === CFG.navSide && this.#rightModes(ch, m, t, usable)) continue;
      if (side === CFG.navSide && CFG.navMode === 'palm') {             // open-palm navigation replaces pinch-and-drag on this hand
        ch.pinch = false; ch.pinchSince = null;
        this.#palmNav(ch, m, t, usable);
        continue;
      }
      if (m.pose === 'pinch' && usable && t >= ch.sizeBlockUntil) {
        ch.pinchSince ??= t;
        if (!ch.pinch && t - ch.pinchSince >= CFG.pinchEnterMs && t - ch.born >= CFG.handAgeMs) {
          ch.pinch = true; ch.clearGesture(); ch.pinchStart = t;
          if (this.state === 'locked') this.state = 'active';     // a fresh deliberate pinch resumes interaction
        }
      } else {                                           // release: immediate
        ch.pinch = false; ch.pinchSince = null; ch.clearGesture();
      }
      if (!ch.pinch) continue;
      if (!ch.settled) {                                 // wait for the fingers to finish closing, then take the baseline
        if (t - ch.pinchStart < CFG.pinchSettleMs) continue;
        ch.settled = true;
        ch.nav = { last: m.pos, cum: { x: 0, y: 0 }, sub: 0, axis: null, perp: 0, par: 0, applied: { x: 0, y: 0 }, lastT: t };
        ch.zoomBase = { ln: m.lnScale, zoom: this.targets.zoom };
        // Edge gesture: only a pinch that STARTS at a zoom limit may cross it (releasing and pinching again = deliberate)
        ch.edgeBase = m.lnScale; ch.edgeFired = false;
        ch.edgeArmed = side === CFG.zoomSide && (this.ctx.mode === 'earth'
          ? this.ctx.canEnter && this.targets.zoom >= CFG.zoomMax * 0.995
          : this.targets.zoom <= CFG.zoomMin * 1.005);
      }
      if (side === CFG.navSide) this.#navigate(ch, m, t);
      else this.#zoom(ch, m);
    }
    this.#fillInfo(live);
  }

  /**
   * Right hand, besides navigation: reposition (index + middle extended). One mode per hand: starting it drops the navigation baseline;
   * leaving it releases at once. Returns true while the hand is owned by it (so navigation is skipped).
   */
  #rightModes(ch, m, t, usable) {
    const guard = t - this.lastFistT < CFG.fistGuardMs || t - ch.born < CFG.handAgeMs || !usable;
    // ---- reposition
    if (m.pose === 'two') {
      ch.pinch = false; ch.pinchSince = null; ch.nav = null; ch.settled = false; ch.palmActive = false; ch.palmSince = null;
      ch.twoSince ??= t; ch.lastTwoT = t;
      if (!ch.moving) {
        if (!guard && t - ch.twoSince >= CFG.moveStableMs) { ch.moving = true; ch.mv = { last: m.pos, sub: { x: 0, y: 0 } }; }
        return true;
      }
      const d = { x: m.pos.x - ch.mv.last.x, y: m.pos.y - ch.mv.last.y };
      ch.mv.last = m.pos;
      if (Math.hypot(d.x, d.y) > CFG.jumpMax) return true;           // tracking glitch
      ch.mv.sub.x += d.x; ch.mv.sub.y += d.y;
      if (Math.hypot(ch.mv.sub.x, ch.mv.sub.y) > CFG.moveDeadzone) {
        this.move.dx += ch.mv.sub.x * CFG.moveGain; this.move.dy += ch.mv.sub.y * CFG.moveGain; ch.mv.sub = { x: 0, y: 0 }; this.inputT = t;
      }
      return true;
    }
    ch.twoSince = null; ch.moving = false; ch.mv = null;              // released: stops at once
    return false;
  }

  /**
   * Left hand, besides pinch-zoom: physical size. Index + middle extended with the other fingers curled; the whole hand moving up
   * enlarges the Earth, down shrinks it, continuously and proportionally to the vertical travel of the hand (wrist-weighted anchor). Horizontal
   * movement and depth are ignored, and it touches nothing but T.size. Each activation takes a fresh baseline; any other pose ends it at
   * once (a fist locks everything separately). Returns true while the hand is owned by it.
   */
  #sizeMode(ch, m, t, usable) {
    const guard = t - this.lastFistT < CFG.fistGuardMs || t - ch.born < CFG.handAgeMs || !usable;
    if (m.pose !== 'two') {
      if (ch.sizing) ch.sizeBlockUntil = t + CFG.sizeStableMs;      // leaving it: no pinch / anything else may start in the same breath
      ch.sizing = null; ch.twoSince = null; return false;
    }
    ch.pinch = false; ch.pinchSince = null; ch.zoomBase = null; ch.settled = false;
    ch.twoSince ??= t;
    if (!ch.sizing) {
      if (guard || t - ch.twoSince < CFG.sizeStableMs) return true;
      ch.sizing = { last: m.pos.y, sub: 0 };                     // fresh baseline at activation
      return true;
    }
    const dy = m.pos.y - ch.sizing.last; ch.sizing.last = m.pos.y;      // wrist-weighted anchor: wrist rotation and moving toward the camera barely shift it
    if (Math.abs(dy) > CFG.jumpMax) return true;                      // tracking glitch
    ch.sizing.sub += dy;
    if (Math.abs(ch.sizing.sub) > CFG.sizeDeadzone) {
      // image y grows downwards: moving up (dy < 0) enlarges. Size is multiplicative so equal travel gives equal ratio at any size.
      const raw = this.targets.size * Math.exp(-CFG.sizeGain * ch.sizing.sub), z = clamp(raw, CFG.sizeMin, CFG.sizeMax);
      this.targets.size = z; this.inputT = t; ch.sizing.sub = 0;
    }
    return true;
  }

  /**
   * Open-palm navigation. The tracked point is the palm centre (wrist + knuckles), never a fingertip. It engages after the palm has been
   * steady for CFG.palmSettleMs, takes its baseline there (so reopening the hand after a lock never moves the Earth), then feeds the same
   * navigation engine as pinch-drag (dominant axis, zoom-dependent scaling downstream). Any other pose ends it at once: no inertia.
   * Reposition (two fingers) is handled before this and keeps priority; afterwards the palm waits so the hand relaxing out of it is not
   * read as a drag.
   */
  #palmNav(ch, m, t, usable) {
    const guard = t - this.lastFistT < CFG.fistGuardMs || t - ch.born < CFG.handAgeMs || !usable
      || t - ch.lastTwoT < CFG.palmAfterGestureMs;
    if (!m.palmNav || !usable) { ch.palmActive = false; ch.palmSince = null; ch.nav = null; ch.settled = false; return; }
    if (ch.palmActive && !ch.nav) ch.palmActive = false;                  // some other mode took the baseline away
    if (!ch.palmActive) {
      if (guard) { ch.palmSince = null; return; }
      ch.palmSince ??= t;
      if (t - ch.palmSince >= CFG.palmSettleMs) {
        ch.palmActive = true; ch.settled = true;
        ch.nav = { last: m.palmPos, cum: { x: 0, y: 0 }, sub: 0, axis: null, perp: 0, par: 0, applied: { x: 0, y: 0 }, lastT: t };
      }
      return;
    }
    this.#navigate(ch, { pos: m.palmPos }, t);
  }


  #cancelPending(live) {
    this.nav = { dx: 0, dy: 0 }; this.move = { dx: 0, dy: 0 };
    for (const { ch } of live) { ch.pinch = false; ch.pinchSince = null; ch.clearGesture(); }
  }

  #fillInfo(live) {
    for (const { side, ch, m } of live) {
      const inf = this.info[side];
      const base = ch.zoomBase;
      Object.assign(inf, {
        pinch: ch.pinch, paused: ch.paused != null, contact: m.gap, indexOut: m.indexOut, thumbOut: m.thumbOut, why: ch.pinch ? (ch.paused != null ? 'paused' : m.pinchWhy) : m.pinchWhy, pose: m.pose, active: (ch.pinch && ch.settled && ch.paused == null) || !!ch.palmActive, engaged: ch.pinch || !!ch.palmActive || !!ch.sizing || ch.moving, mode: ch.sizing ? 'resize' : ch.moving ? 'move' : ch.palmActive ? 'navigate' : ch.pinch ? (side === CFG.navSide ? 'navigate' : 'zoom') : null, gap: m.gap, scale: m.palmPx, fore: m.foreshorten,
        dx: ch.nav?.applied.x ?? 0, dy: ch.nav?.applied.y ?? 0, axis: ch.nav?.axis ?? null,
        depth: base ? Math.exp(-(m.lnScale - base.ln)) : 1,     // relative to the pinch baseline; <1 = closer
      });
    }
  }

  /**
   * Right hand: grab-and-drag. The palm's frame-to-frame displacement is applied while the pinch is held, restricted to
   * ONE axis. The axis locks after a little travel and can only switch after clear, sustained perpendicular motion.
   */
  #navigate(ch, m, t) {
    const n = ch.nav;
    const dt = Math.max(0.001, (t - n.lastT) / 1000); n.lastT = t;
    const d = { x: m.pos.x - n.last.x, y: m.pos.y - n.last.y };
    n.last = m.pos;
    if (Math.hypot(d.x, d.y) > CFG.jumpMax) return;                 // tracking glitch: ignore this frame
    const emit = (dx, dy) => { this.inputT = t; this.nav.dx += dx; this.nav.dy += dy; n.applied.x += dx; n.applied.y += dy; };

    if (!n.axis) {
      n.cum.x += d.x; n.cum.y += d.y;
      const ax = Math.abs(n.cum.x), ay = Math.abs(n.cum.y), mx = Math.max(ax, ay);
      const clear = mx >= CFG.axisLock * 1.0 && Math.max(ax, ay) >= CFG.axisSwitchRatio * Math.min(ax, ay);
      if (clear || mx >= CFG.axisLockMax) {
        n.axis = ax >= ay ? 'x' : 'y'; n.perp = n.par = 0;
        if (n.axis === 'x') emit(n.cum.x, 0); else emit(0, n.cum.y);   // nothing lost: apply travel along the chosen axis
      }
      return;
    }
    const par = n.axis === 'x' ? d.x : d.y, perp = n.axis === 'x' ? d.y : d.x;
    const leak = Math.exp(-dt / CFG.axisLeakS);
    n.par = n.par * leak + par; n.perp = n.perp * leak + perp;
    if (Math.abs(n.perp) > CFG.axisSwitch && Math.abs(n.perp) > CFG.axisSwitchRatio * Math.abs(n.par)) {
      n.axis = n.axis === 'x' ? 'y' : 'x'; n.perp = n.par = 0; n.sub = 0;
      return;
    }
    n.sub += par;
    if (Math.abs(n.sub) > CFG.navDeadzone) { if (n.axis === 'x') emit(n.sub, 0); else emit(0, n.sub); n.sub = 0; }
  }

  /** Left hand: zoom proportional to the change in estimated hand depth (ln of apparent palm scale); other motion ignored. */
  #zoom(ch, m) {
    const b = ch.zoomBase;
    const gain = CFG.depthGain ?? Math.log(CFG.zoomMax / CFG.zoomMin) / Math.log(CFG.depthRange);   // ln(zoom) per ln(depth ratio)
    let d = m.lnScale - b.ln;
    d = Math.abs(d) < CFG.depthDead ? 0 : d - Math.sign(d) * CFG.depthDead;
    if (ch.edgeArmed && !ch.edgeFired) {
      const e = m.lnScale - ch.edgeBase;
      if (this.ctx.mode === 'earth' && e > CFG.edgeThreshold) { this.edge = 'in'; ch.edgeFired = true; }
      else if (this.ctx.mode === 'street' && e < -CFG.edgeThreshold) { this.edge = 'out'; ch.edgeFired = true; }
    }
    const raw = b.zoom * Math.exp(gain * d);
    const z = clamp(raw, CFG.zoomMin, CFG.zoomMax);
    this.targets.zoom = z;
    if (z !== raw) ch.zoomBase = { ln: m.lnScale, zoom: z };       // at a limit: re-baseline so reversing responds at once
  }
}
