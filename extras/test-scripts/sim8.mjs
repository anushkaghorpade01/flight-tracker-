import { GestureController, CFG } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
CFG.navSide = 'Right'; CFG.zoomSide = 'Left'; CFG.swapHandedness = false; CFG.navMode = 'pinch';   // the convention these fixtures were written for
const ASPECT = 16 / 9, D = Math.PI / 180;
// Synthetic hand (metres, wrist at origin, y up the image). Pinch variants: thumb pad on the index fingertip, other three fingers curled.
// This is a geometric stand-in for the four reference screenshots (front / sideways / tilted-close / imprecise tip landmark): real landmark noise
// is NOT reproduced here.
const MCP = [[-0.03, -0.09, 0], [-0.01, -0.095, 0], [0.01, -0.09, 0], [0.03, -0.08, 0]];
function base({ kind, bend = 0.5, tipErr = 0 }) {
  const P = Array.from({ length: 21 }, () => [0, 0, 0]);
  MCP.forEach(([x, y, z], f) => { P[5 + f * 4] = [x, y, z]; });
  P[1] = [-0.02, -0.02, 0]; P[2] = [-0.045, -0.04, -0.005]; P[3] = [-0.06, -0.06, -0.01]; P[4] = [-0.07, -0.08, -0.012];
  // curled middle/ring/pinky
  for (const f of [1, 2, 3]) { const [x, y] = MCP[f]; const m = 5 + f * 4; P[m + 1] = [x, y - 0.02, -0.025]; P[m + 2] = [x, y + 0.01, -0.04]; P[m + 3] = [x, y + 0.03, -0.02]; }
  if (kind === 'fist') {
    const [x, y] = MCP[0]; P[6] = [x, y - 0.02, -0.025]; P[7] = [x, y + 0.01, -0.04]; P[8] = [x, y + 0.03, -0.02]; P[4] = [-0.0, -0.05, -0.05];
  } else if (kind === 'palm') {
    for (const f of [0, 1, 2, 3]) { const [x, y] = MCP[f]; const m = 5 + f * 4; P[m + 1] = [x, y - 0.045, 0]; P[m + 2] = [x, y - 0.07, 0]; P[m + 3] = [x, y - 0.09, 0]; }
    P[4] = [-0.085, -0.04, 0];
  } else {                                                        // curled-finger pinch: index bent by `bend` (0 straight .. 1 strongly hooked)
    const [x, y] = MCP[0], L1 = 0.045, L2 = 0.025, L3 = 0.02, a1 = bend * 0.9, a2 = bend * 1.1;
    const pip = [x, y - L1 * Math.cos(a1 * 0.6), -L1 * Math.sin(a1 * 0.6) - 0.01];
    const dip = [pip[0] - 0.004, pip[1] - L2 * Math.cos(a1 * 0.9 + a2 * 0.3), pip[2] - L2 * Math.sin(a1 * 0.9 + a2 * 0.3)];
    const tip = [dip[0] - 0.01, dip[1] - L3 * Math.cos(a1 + a2 * 0.8), dip[2] - L3 * Math.sin(a1 + a2 * 0.8)];
    P[6] = pip; P[7] = dip; P[8] = [tip[0], tip[1], tip[2]];
    // thumb tip meets the index tip from the side
    P[4] = [tip[0] + 0.012, tip[1] + 0.006, tip[2] + 0.004]; P[3] = [P[4][0] + 0.012, P[4][1] + 0.02, P[4][2] + 0.004]; P[2] = [-0.045, -0.03, -0.004];
    if (tipErr) { P[8] = [tip[0] - 0.01 * tipErr / 0.25 * 0.5, tip[1] - tipErr * 0.09, tip[2]]; }   // index-tip landmark pushed past the real tip
  }
  return P;
}
const rot = (P, rx, ry, rz) => { const cx = Math.cos(rx * D), sx = Math.sin(rx * D), cy = Math.cos(ry * D), sy = Math.sin(ry * D), cz = Math.cos(rz * D), sz = Math.sin(rz * D);
  return P.map(([x, y, z]) => { let a = y * cx - z * sx, b = y * sx + z * cx; y = a; z = b; a = x * cy + z * sy; b = -x * sy + z * cy; x = a; z = b; a = x * cz - y * sz; b = x * sz + y * cz; return [a, b, z]; }); };
function hand({ kind = 'pinch', rx = 0, ry = 0, rz = 0, bend = 0.5, tipErr = 0, cx = 0.7, cy = 0.6, k = 1, score = 0.95, side = 'Right', noise = 0, label }) {
  const R = rot(base({ kind, bend, tipErr }), rx, ry, rz);
  const n = () => (noise ? (Math.random() - 0.5) * noise : 0);
  const landmarks = R.map(([x, y, z]) => ({ x: cx + (k * x) / ASPECT / 0.09 * 0.15 + n(), y: cy + (k * y) / 0.09 * 0.15 + n(), z: 0 }));
  const worldLandmarks = R.map(([x, y, z]) => ({ x: (side === 'Right' ? -x : x) + n() * 0.05, y: y + n() * 0.05, z: z + n() * 0.05 }));
  return { landmarks, worldLandmarks, label: label ?? side, score };
}
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? 'PASS' : 'FAIL', m); };
function fresh() { const g = new GestureController({ aspect: ASPECT }); let t = 0; const run = (ms, f) => { for (let e = 0; e < ms; e += 33) { t += 33; const h = f(e); g.update(h === null ? [] : [].concat(h), t); } };
  run(800, () => hand({ kind: 'palm' })); g.settle(); run(300, () => hand({ kind: 'palm' })); return { g, run, now: () => t }; }

console.log('--- classification of the reference-style poses (pose must be pinch, never fist)');
const variants = { 'A front, index up': { bend: 0.4 }, 'B sideways (rz 80)': { bend: 0.6, rz: 80 }, 'B2 sideways (rz -80)': { bend: 0.6, rz: -80 }, 'C tilted/close (rx 50 ry 40)': { bend: 0.5, rx: 50, ry: 40 }, 'C2 (rx -40 ry -50)': { bend: 0.5, rx: -40, ry: -50 }, 'D imprecise tip landmark': { bend: 0.5, tipErr: 0.3 }, 'E side view (ry 80)': { bend: 0.5, ry: 80 }, 'F palm-facing-down (rx 85)': { bend: 0.5, rx: 85 } };
for (const [name, v] of Object.entries(variants)) {
  const { g, run } = fresh(); run(400, () => hand({ kind: 'pinch', ...v })); const i = g.info.Right;
  ok(i.pose === 'pinch' && g.state === 'active', `${name}: pose ${i.pose} contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)} ${i.why}`);
}
console.log('--- strongly hooked index (bend 0.9-1.1) and landmark noise');
for (const bend of [0.8, 1.0, 1.2]) { const { g, run } = fresh(); run(400, () => hand({ kind: 'pinch', bend })); const i = g.info.Right; ok(i.pose === 'pinch', `bend ${bend}: pose ${i.pose} contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)} ${i.why}`); }
{ const { g, run } = fresh(); let flips = 0; run(300, () => hand({ kind: 'pinch', bend: 0.7, noise: 0.01 })); for (let k = 0; k < 150; k++) { run(33, () => hand({ kind: 'pinch', bend: 0.7, rx: 30, rz: 40, noise: 0.01 })); if (!g.info.Right.pinch || g.state !== 'active') flips++; } ok(flips === 0, `pinch stable through 5 s of landmark noise (flips ${flips})`); }
console.log('--- the same fist, rotated, must stay a fist');
for (const [rx, ry, rz] of [[0, 0, 0], [0, 0, 80], [50, 40, 0], [0, 80, 0]]) { const { g, run } = fresh(); run(500, () => hand({ kind: 'fist', rx, ry, rz })); ok(g.state === 'locked', `fist rot(${rx},${ry},${rz}) -> ${g.state} (${g.info.Right.pose}, idxOut ${g.info.Right.indexOut.toFixed(2)})`); }

console.log('--- transitions while holding the pinch (A -> B -> C -> D -> E), hand centre fixed');
{
  const { g, run } = fresh(); const seq = Object.values(variants); let released = 0, last = 'pinch';
  run(400, () => hand({ kind: 'pinch', ...seq[0] })); g.consumeNav();
  let nav = 0; const watch = () => { if (g.info.Right.pose !== 'pinch') released++; const n = g.consumeNav(); nav += Math.abs(n.dx) + Math.abs(n.dy); };
  for (let s = 0; s < seq.length - 1; s++) {
    const a = seq[s], b = seq[s + 1];
    for (let k = 0; k <= 12; k++) { const u = k / 12; const lerp = (p, q) => (p ?? 0) + ((q ?? 0) - (p ?? 0)) * u; run(33, () => hand({ kind: 'pinch', bend: lerp(a.bend, b.bend), rx: lerp(a.rx, b.rx), ry: lerp(a.ry, b.ry), rz: lerp(a.rz, b.rz), tipErr: lerp(a.tipErr, b.tipErr) })); watch(); }
  }
  ok(released === 0, `pinch maintained through all pose transitions (frames not-pinch: ${released})`);
  ok(g.state === 'active', `never locked (${g.state})`);
  console.log(`  navigation emitted while only rotating: ${nav.toFixed(3)} video-heights (hand centre fixed)`);
  ok(nav < 0.15, 'wrist rotation alone causes little navigation');
}
console.log('--- navigation directions with a curled-finger pinch');
{
  const { g, run } = fresh(); run(400, () => hand({ kind: 'pinch', bend: 0.5, cx: 0.5 })); g.consumeNav(); let sum = { dx: 0, dy: 0 };
  const go = (fn) => { sum = { dx: 0, dy: 0 }; run(700, (e) => { const h = fn(e); return h; }); const n = g.consumeNav(); sum.dx += n.dx; sum.dy += n.dy; };
  let cx = 0.5; run(700, () => hand({ kind: 'pinch', bend: 0.5, cx: (cx += 0.004) })); let n = g.consumeNav(); ok(n.dx < -0.05, `hand moves screen-left (raw x up): nav dx ${n.dx.toFixed(3)} (surface left = east)`);
  run(150, () => hand({ kind: 'palm', cx })); run(300, () => hand({ kind: 'pinch', bend: 0.5, rz: 60, cx })); g.consumeNav(); let cy = 0.6; run(700, () => hand({ kind: 'pinch', bend: 0.5, rz: 60, cx, cy: (cy += 0.004) })); n = g.consumeNav(); ok(n.dy > 0.05 && Math.abs(n.dx) < 1e-6, `rotated hand moves down: nav dy ${n.dy.toFixed(3)}`);
}
console.log('--- tracking unreliable / occlusion while pinching');
{
  const { g, run } = fresh(); run(500, () => hand({ kind: 'pinch', cx: 0.5 })); g.consumeNav(); let cx = 0.5; run(300, () => hand({ kind: 'pinch', cx: (cx += 0.003) })); g.consumeNav();
  const before = g.info.Right.pinch;
  run(250, () => hand({ kind: 'pinch', cx: 1.6 }));            // hand out of frame: pause
  const n1 = g.consumeNav(); ok(before && g.info.Right.paused && Math.abs(n1.dx) < 1e-9, `low confidence pauses without moving (paused ${g.info.Right.paused}, dx ${n1.dx})`);
  const jump = cx + 0.05; run(66, () => hand({ kind: 'pinch', cx: jump })); g.consumeNav(); let cc = jump; run(500, () => hand({ kind: 'pinch', cx: (cc += 0.003) }));
  const n2 = g.consumeNav(); ok(g.info.Right.pinch && n2.dx < 0 && Math.abs(n2.dx) < 0.1, `resumes the same pinch with no jump: only post-resume motion counts (dx ${n2.dx.toFixed(3)}, expected ~ -0.07; the 0.05 jump while unreliable ignored)`); cx = cc;
  // brief fingertip occlusion: contact spikes for 66 ms
  run(300, () => hand({ kind: 'pinch', cx })); run(66, () => hand({ kind: 'palm', cx })); run(300, () => hand({ kind: 'pinch', cx }));
  ok(g.info.Right.pinch && g.state === 'active', 'a 66 ms fingertip drop-out does not release the pinch');
  run(200, () => hand({ kind: 'palm', cx })); ok(!g.info.Right.pinch, 'a real release (>= 100 ms) does');
  run(500, () => hand({ kind: 'pinch', cx })); run(200, () => hand({ kind: 'fist', cx })); ok(g.state === 'locked', 'deliberate fist still locks');
  // long loss -> release
  const s2 = fresh(); s2.run(500, () => hand({ kind: 'pinch' })); s2.run(1500, () => hand({ kind: 'pinch', cx: 1.6 })); ok(!s2.g.info.Right.pinch, 'unreliable for > 1.2 s eventually releases');
}
console.log('--- real-session failure modes (from the exported diagnostics)');
{ const { g, run } = fresh(); run(400, () => hand({ kind: 'pinch', cx: 0.5 })); g.consumeNav();
  run(400, () => hand({ kind: 'pinch', cx: 0.5, score: 0.55 })); ok(g.info.Right.pinch && !g.info.Right.paused, 'label confidence 0.55 on the hand that is pinching does not interrupt the pinch');
  run(400, () => hand({ kind: 'pinch', cx: 0.5, label: 'Left' })); ok(g.info.Right.pinch && g.state === 'active', 'MediaPipe label flipping Right->Left on the pinching hand keeps the pinch with its own channel');
  const { g: g2, run: r2 } = fresh(); r2(400, () => hand({ kind: 'pinch', cx: 0.5, cy: 0.98 })); ok(g2.info.Right.pinch && !g2.info.Right.paused, 'wrist below the bottom of the frame (forearm out of shot) does not pause the pinch'); }
console.log('--- fist then a deliberate pinch with no open hand in between (seen in the real session)');
{ const { g, run } = fresh(); run(500, () => hand({ kind: 'pinch', cx: 0.5 })); run(300, () => hand({ kind: 'fist', cx: 0.5 })); ok(g.state === 'locked', 'fist locks');
  run(500, () => hand({ kind: 'pinch', cx: 0.5 })); ok(g.state === 'locked', 'a pinch within 0.5 s of the fist (fist opening) is ignored');
  run(1500, () => hand({ kind: 'pinch', cx: 0.5 })); ok(g.state === 'active' && g.info.Right.pinch, 'a sustained deliberate pinch after the fist resumes interaction (state ' + g.state + ')'); }
console.log('--- thumb-index touching with a deeply curled index is a pinch, a real fist is not');
{ const { g, run } = fresh(); run(400, () => hand({ kind: 'pinch', bend: 1.2, cx: 0.5 })); ok(g.info.Right.pinch && g.state === 'active', 'very curled index with touching tips stays a pinch'); }
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
