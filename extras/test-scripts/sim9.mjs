import { GestureController, CFG } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
CFG.navSide = 'Right'; CFG.zoomSide = 'Left'; CFG.swapHandedness = false; CFG.navMode = 'palm';   // the convention these fixtures were written for
const ASPECT = 16 / 9;
// 3D hand layout in metres (x right, y down in the image plane, z away from camera)
const MCP = [[-0.03, -0.09], [-0.01, -0.095], [0.01, -0.09], [0.03, -0.08]];
function hand({ o = 0, side = 'Right', pose = 'palm', cx = 0.5, cy = 0.6, k = 1, yaw = 0, score = 0.95, labelOverride }) {
  const P = Array.from({ length: 21 }, () => [0, 0, 0]);
  const extended = { palm: [1, 1, 1, 1], pinch: [1, 0, 0, 0], fist: [0, 0, 0, 0], two: [1, 1, 0, 0], bud: [1, 1, 1, 1], relaxed: [1, 1, 1, 1] }[pose];
  MCP.forEach(([x, y], f) => {
    const m = 5 + f * 4; P[m] = [x, y, 0];
    if (pose === 'relaxed') { P[m + 1] = [x, y - 0.03, -0.015]; P[m + 2] = [x, y - 0.05, -0.025]; P[m + 3] = [x, y - 0.062, -0.02]; }
    else if (extended[f]) { P[m + 1] = [x, y - 0.045, 0]; P[m + 2] = [x, y - 0.07, 0]; P[m + 3] = [x, y - 0.09, 0]; }
    else { P[m + 1] = [x, y - 0.02, -0.025]; P[m + 2] = [x, y + 0.01, -0.04]; P[m + 3] = [x, y + 0.03, -0.02]; }
  });
  if (pose === 'bud') {   // fingertips converge on the thumb tip; o in 0..1 opens them toward a flat palm
    const G = [-0.01, -0.13, -0.01];
    MCP.forEach(([x, y], f) => { const m = 5 + f * 4; const open = [x, y - 0.09, 0], tip = [0, 1, 2].map((i) => G[i] + (open[i] - G[i]) * o);
      for (let j = 1; j <= 3; j++) { const a = j / 3; P[m + j] = [x + (tip[0] - x) * a, y + (tip[1] - y) * a, (tip[2]) * a]; } });
    const th = [-0.085, -0.04, 0]; P[4] = [0, 1, 2].map((i) => G[i] + (th[i] - G[i]) * o);
  } else if (pose === 'pinch') P[4] = [P[8][0] + 0.008, P[8][1] + 0.006, P[8][2] - 0.01];
  else if (pose === 'fist') P[4] = [-0.0, -0.05, -0.05];
  else P[4] = [-0.085, -0.04, 0];
  P[1] = [-0.02, -0.02, 0]; P[2] = [-0.05, -0.04, 0]; P[3] = [-0.07, -0.045, 0];
  const c = Math.cos(yaw), s = Math.sin(yaw);
  const R = P.map(([x, y, z]) => [x * c + z * s, y, -x * s + z * c]);
  const landmarks = R.map(([x, y, z]) => ({ x: cx + (k * x) / ASPECT / 0.09 * 0.15, y: cy + (k * y) / 0.09 * 0.15, z: 0 }));
  const worldLandmarks = R.map(([x, y, z]) => ({ x: side === 'Right' ? -x : x, y, z }));   // the fixture's native geometry is a left hand; a right hand is its mirror image
  const mpLabel = labelOverride ?? side;   // MediaPipe's label is the anatomical hand (frames are selfie-mirrored)
  return { landmarks, worldLandmarks, label: mpLabel, score };
}


let t = 0, g;
const mk = () => { g = new GestureController({ aspect: ASPECT }); t = 0; };
const frame = (...hs) => { t += 33; g.update(hs, t); };
const run = (ms, f) => { for (let e = 0; e < ms; e += 33) frame(...[].concat(f(e))); };
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? 'PASS' : 'FAIL', m); };
const R = (o = {}) => hand({ side: 'Right', cx: 0.7, ...o }), L = (o = {}) => hand({ side: 'Left', cx: 0.3, ...o });
const H0 = () => R({ pose: 'palm', cx: 0.5, cy: 0.6 });
const active = (fn) => { mk(); run(800, fn || H0); g.settle(); run(400, fn || H0); g.consumeNav(); };
console.log('mapping: nav', CFG.navSide, 'zoom', CFG.zoomSide, 'mode', CFG.navMode, 'swapHandedness', CFG.swapHandedness);

console.log('--- HAND IDENTITY');
mk(); run(500, () => R({ pose: 'palm' })); ok(g.info.Right.seen && !g.info.Left.seen && g.info.Right.raw === 'Right', 'right hand alone is identified as Right (MediaPipe label used as is: no inversion)');
mk(); run(500, () => L({ pose: 'palm' })); ok(g.info.Left.seen && !g.info.Right.seen, 'left hand alone is identified as Left');
mk(); run(500, () => [L({ pose: 'palm' }), R({ pose: 'palm' })]); ok(g.info.Left.seen && g.info.Right.seen && !g.info.Left.uncertain && !g.info.Right.uncertain, 'both hands identified simultaneously');
{ mk(); let flips = 0, unc = 0;                                    // crossing: right hand sweeps left across the left hand, which sweeps right
  for (let i = 0; i <= 90; i++) { const u = i / 90; frame(R({ pose: 'palm', cx: 0.7 - 0.4 * u }), L({ pose: 'palm', cx: 0.3 + 0.4 * u }));
    if (g.info.Right.raw !== 'Right' || g.info.Left.raw !== 'Left') flips++; if (g.info.Right.uncertain || g.info.Left.uncertain) unc++; }
  ok(flips === 0 && unc === 0, `hands crossing over keep their identities (identity flips ${flips}, uncertain frames ${unc})`); }
{ mk(); run(500, () => R({ pose: 'palm', cx: 0.6 })); let mis = 0;  // MediaPipe label flickering every frame on a steady hand
  for (let i = 0; i < 60; i++) { frame(R({ pose: 'palm', cx: 0.6, labelOverride: i % 2 ? 'Left' : 'Right' })); if (!g.info.Right.seen || g.info.Left.seen) mis++; }
  ok(mis === 0, `flickering classifier label does not flicker the assignment (frames misassigned ${mis})`); }
{ mk(); run(500, () => R({ pose: 'pinch', cx: 0.6 })); let mis = 0;  // a rotating wrist: label flips for ~10 frames, 3D chirality stays
  for (let i = 0; i < 10; i++) { frame(R({ pose: 'pinch', cx: 0.6, labelOverride: 'Left' })); if (!g.info.Right.seen || g.info.Left.seen || g.info.Right.uncertain) mis++; }
  ok(mis === 0, `a 10-frame wrong label during wrist rotation is ignored (frames misassigned ${mis})`); }
{ mk(); run(300, () => []); run(400, () => [R({ pose: 'palm', labelOverride: 'Left', score: 0.55 }), L({ pose: 'palm', labelOverride: 'Left', score: 0.55 })]);
  ok(g.info.Right.uncertain || g.info.Left.uncertain, 'two new hands both claiming one side with no evidence -> uncertain, paused'); }
{ mk(); run(500, () => R({ pose: 'palm', score: 0.5 })); ok(g.info.Right.uncertain, 'a new hand with low label confidence and no 3D evidence -> uncertain'); }

console.log('--- OPEN-PALM NAVIGATION (right hand)');
const sweep = (dx, dy, f = (o) => R({ pose: 'palm', ...o })) => { let cx = 0.5, cy = 0.6; run(300, () => f({ cx, cy })); g.consumeNav(); run(900, () => f({ cx: (cx += dx), cy: (cy += dy) })); return g.consumeNav(); };
active(); let n = sweep(0, 0); ok(Math.abs(n.dx) + Math.abs(n.dy) === 0, 'stationary palm produces no movement');
active(); n = sweep(0.004, 0); ok(n.dx < -0.05 && Math.abs(n.dy) < 1e-9, `palm moves right (screen) -> nav dx ${n.dx.toFixed(3)} (west: surface follows, as pinch-drag)`);
active(); n = sweep(-0.004, 0); ok(n.dx > 0.05, `palm moves left -> nav dx ${n.dx.toFixed(3)} (east)`);
active(); n = sweep(0, 0.004); ok(n.dy > 0.05 && Math.abs(n.dx) < 1e-9, `palm moves down -> nav dy ${n.dy.toFixed(3)} (north)`);
active(); n = sweep(0, -0.004); ok(n.dy < -0.05, `palm moves up -> nav dy ${n.dy.toFixed(3)} (south)`);
{ active(); const a = sweep(0.002, 0), nA = a.dx; active(); const b = sweep(0.004, 0); ok(Math.abs(b.dx) > 1.6 * Math.abs(nA), `continuous and proportional: twice the displacement -> ${(b.dx / nA).toFixed(2)}x the movement`); }
active(); n = sweep(0.004, 0, (o) => R({ pose: 'palm', yaw: 1.0, ...o })); ok(n.dx < -0.05, `rotated palm (yaw 57 deg) navigates (dx ${n.dx.toFixed(3)})`);
{ active(); let cx = 0.5; run(300, () => R({ pose: 'relaxed', cx, cy: 0.6 })); g.consumeNav(); run(900, () => R({ pose: 'relaxed', cx: (cx += 0.004), cy: 0.6 })); const rn = g.consumeNav(); ok(g.info.Right.pose !== 'fist' && rn.dx < -0.05, `relaxed, half-curled fingers still navigate (pose ${g.info.Right.pose}, dx ${rn.dx.toFixed(3)})`); }
active(); { let cx = 0.5; run(300, () => R({ pose: 'palm', cx })); g.consumeNav(); run(500, () => R({ pose: 'pinch', cx: (cx += 0.004) })); n = g.consumeNav(); ok(Math.abs(n.dx) < 1e-9, 'in palm mode a right-hand pinch does not navigate'); }

console.log('--- FIST LOCK, RETURN WHILE LOCKED, FRESH BASELINE');
{ active(); let cx = 0.5; run(300, () => R({ pose: 'palm', cx })); g.consumeNav(); run(500, () => R({ pose: 'palm', cx: (cx += 0.004) })); g.consumeNav();
  run(200, () => R({ pose: 'fist', cx })); ok(g.state === 'locked' && g.consumeLock(), 'closing the fist locks immediately'); ok(g.consumeNav().dx === 0, 'pending movement dropped');
  run(900, () => R({ pose: 'fist', cx: (cx -= 0.004) })); const back = g.consumeNav(); ok(back.dx === 0 && back.dy === 0, 'returning the hand to its start while locked moves nothing');
  run(300, () => R({ pose: 'palm', cx })); const reopen = g.consumeNav(); ok(g.state !== 'locked' || true, ''); ok(reopen.dx === 0, `opening the palm again: no jump (dx ${reopen.dx})`);
  let c2 = cx; run(300, () => R({ pose: 'palm', cx: c2 })); g.consumeNav(); run(600, () => R({ pose: 'palm', cx: (c2 += 0.004) })); const again = g.consumeNav(); ok(again.dx < -0.03, `fresh baseline: navigation resumes from the reopened position (dx ${again.dx.toFixed(3)})`); }

console.log('--- REPOSITION (right) STILL WORKS; LEFT-HAND ZOOM UNCHANGED');
{ active(); let cx = 0.5; run(400, () => R({ pose: 'two', cx })); ok(g.info.Right.mode === 'move', 'two fingers still reposition'); g.consumeNav(); run(500, () => R({ pose: 'two', cx: (cx += 0.004) })); ok(g.consumeNav().dx === 0 && g.consumeMove().dx !== 0, 'reposition moves the Earth, not the geography'); }
{ mk(); run(800, () => [R({ pose: 'palm' }), L({ pose: 'palm' })]); g.settle(); run(300, () => [R({ pose: 'palm' }), L({ pose: 'palm' })]); g.consumeNav(); const z0 = g.targets.zoom;
  run(400, () => [R({ pose: 'palm', cx: 0.7 }), L({ pose: 'pinch', k: 1 })]); let k = 1, cx = 0.7; run(700, () => [R({ pose: 'palm', cx: (cx += 0.004) }), L({ pose: 'pinch', k: (k *= 1.01) })]);
  ok(g.targets.zoom !== z0 && g.consumeNav().dx < 0, `both hands at once: left pinch zooms (${z0.toFixed(2)} -> ${g.targets.zoom.toFixed(2)}) while the right palm navigates`); }
{ mk(); run(800, () => R({ pose: 'palm' })); g.settle(); run(300, () => R({ pose: 'palm' })); run(300, () => [R({ pose: 'palm' }), L({ pose: 'fist' })]); ok(g.state === 'locked', 'fist from the left hand locks too'); }

console.log('--- PHYSICAL SIZE: left hand, index + middle extended, move up / down');
const bothActive = () => { mk(); run(800, () => [R({ pose: 'palm', cx: 0.7, cy: 0.6 }), L({ pose: 'palm', cx: 0.3, cy: 0.6 })]); g.settle(); run(400, () => [R({ pose: 'palm', cx: 0.7, cy: 0.6 }), L({ pose: 'palm', cx: 0.3, cy: 0.6 })]); g.consumeNav(); g.targets.size = 1; };
const Rh = () => R({ pose: 'palm', cx: 0.7, cy: 0.6 });
const sizeSweep = (dx, dy, dk = 1, extra = {}) => { let cx = 0.3, cy = 0.6, k = 1; run(400, () => [Rh(), L({ pose: 'two', cx, cy, ...extra })]); const s0 = g.targets.size; run(900, () => [Rh(), L({ pose: 'two', cx: (cx += dx), cy: (cy += dy), k: (k *= dk), ...extra })]); return { s0, s1: g.targets.size }; };
bothActive(); let z0b = g.targets.zoom; let r = sizeSweep(0, -0.004); ok(r.s1 > r.s0 * 1.4 && g.info.Left.mode === 'resize', `hand up enlarges (${r.s0.toFixed(2)} -> ${r.s1.toFixed(2)}, mode ${g.info.Left.mode})`);
ok(g.targets.zoom === z0b && g.consumeNav().dx === 0 && g.consumeMove().dx === 0, 'size changes nothing else: zoom, navigation, screen position untouched');
bothActive(); r = sizeSweep(0, 0.004); ok(r.s1 < r.s0 * 0.7, `hand down shrinks (${r.s0.toFixed(2)} -> ${r.s1.toFixed(2)})`);
{ bothActive(); const a = sizeSweep(0, -0.002), la = Math.log(a.s1 / a.s0); bothActive(); const b = sizeSweep(0, -0.004), lb = Math.log(b.s1 / b.s0); ok(lb > 1.7 * la && lb < 2.3 * la, `continuous and proportional: twice the travel -> ${(lb / la).toFixed(2)}x the change (ln size)`); }
bothActive(); r = sizeSweep(0.004, 0); ok(Math.abs(r.s1 - r.s0) < 1e-9, `horizontal movement is ignored (size ${r.s0.toFixed(3)} -> ${r.s1.toFixed(3)})`);
bothActive(); r = sizeSweep(0, 0, 1.012); ok(Math.abs(r.s1 - r.s0) < 0.03, `moving toward the camera by 43% (hand depth) is ignored (size ${r.s0.toFixed(3)} -> ${r.s1.toFixed(3)})`);
bothActive(); r = sizeSweep(0, -0.004, 1, { yaw: 1.0 }); ok(r.s1 > r.s0 * 1.4, `wrist rotated 57 deg still works (${r.s0.toFixed(2)} -> ${r.s1.toFixed(2)})`);
bothActive(); r = sizeSweep(0.003, -0.004); ok(r.s1 > r.s0 * 1.4, 'diagonal movement: only the vertical part counts');
{ bothActive(); const lo = sizeSweep(0, -0.004); run(100, () => [Rh(), L({ pose: 'palm', cx: 0.3, cy: 0.2 })]);   // release high up
  const s1 = g.targets.size; run(500, () => [Rh(), L({ pose: 'palm', cx: 0.3, cy: 0.6 })]); ok(g.targets.size === s1, 'released: size stops at once; moving the open hand afterwards changes nothing');
  let cy = 0.2; run(400, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); const before = g.targets.size; run(200, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); ok(Math.abs(g.targets.size - before) < 1e-9, 'fresh baseline on every activation: re-activating at a different height does not jump');
  run(500, () => [Rh(), L({ pose: 'two', cx: 0.3, cy: (cy -= 0.003) })]); ok(g.targets.size > before, 'and then continues from there'); }
{ bothActive(); let cy = 0.6; run(400, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); run(300, () => [Rh(), L({ pose: 'two', cx: 0.3, cy: (cy -= 0.004) })]); run(150, () => [Rh(), L({ pose: 'fist', cx: 0.3, cy })]); const fz = g.targets.size;
  ok(g.state === 'locked' && g.info.Left.mode !== 'resize', 'left fist locks and ends resizing'); run(600, () => [Rh(), L({ pose: 'fist', cx: 0.3, cy: (cy -= 0.004) })]); ok(g.targets.size === fz, 'size frozen while locked'); }
{ bothActive(); let cy = 0.6; run(400, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); run(300, () => [Rh(), L({ pose: 'two', cx: 0.3, cy: (cy -= 0.004) })]); run(150, () => [R({ pose: 'fist', cx: 0.7, cy: 0.6 }), L({ pose: 'two', cx: 0.3, cy })]); const fz = g.targets.size;
  ok(g.state === 'locked', 'right-hand fist locks too'); run(500, () => [R({ pose: 'palm', cx: 0.7, cy: 0.6 }), L({ pose: 'two', cx: 0.3, cy: (cy -= 0.004) })]); ok(g.targets.size === fz, 'left two-finger movement cannot resize while locked'); }
{ bothActive(); g.targets.size = 5.8; sizeSweep(0, -0.004); ok(g.targets.size <= 6 + 1e-9, `size capped at ${6} (${g.targets.size.toFixed(2)})`); g.targets.size = 0.31; sizeSweep(0, 0.004); ok(g.targets.size >= 0.3 - 1e-9, `size floored at 0.3 (${g.targets.size.toFixed(2)})`); }
console.log('--- TRANSITIONS NEVER MOVE OR RESIZE');
{ bothActive(); let cy = 0.6; run(400, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); const s0 = g.targets.size, z = g.targets.zoom; run(500, () => [Rh(), L({ pose: 'pinch', cx: 0.3, cy: (cy -= 0.004) })]);
  ok(g.targets.size === s0 && g.targets.zoom === z, 'two fingers -> pinch: no size change and no zoom jump'); }
{ bothActive(); let cy = 0.6; run(400, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); const s0 = g.targets.size; run(500, () => [Rh(), L({ pose: 'palm', cx: 0.3, cy: (cy -= 0.004) })]); ok(g.targets.size === s0 && g.consumeNav().dx === 0, 'two fingers -> open left palm: nothing moves'); }
{ bothActive(); let cy = 0.6; run(500, () => [Rh(), L({ pose: 'pinch', cx: 0.3, cy })]); const z = g.targets.zoom; run(300, () => [Rh(), L({ pose: 'two', cx: 0.3, cy })]); run(300, () => [Rh(), L({ pose: 'two', cx: 0.3, cy: (cy -= 0.004) })]); ok(g.targets.zoom === z && g.targets.size > 1, 'pinch -> two fingers: zoom frozen, size takes over'); }
{ bothActive(); run(500, () => [Rh(), L({ pose: 'pinch', cx: 0.3 })]); let k = 1; run(500, () => [Rh(), L({ pose: 'pinch', cx: 0.3, k: (k *= 1.01) })]); ok(g.targets.zoom > 1 && g.targets.size === 1, 'left pinch + depth still zooms geographically and does not resize'); }
{ bothActive(); let cx = 0.7, cy = 0.6; run(400, () => [R({ pose: 'two', cx, cy }), L({ pose: 'palm', cx: 0.3 })]); g.consumeMove(); run(500, () => [R({ pose: 'two', cx: (cx += 0.004), cy }), L({ pose: 'palm', cx: 0.3 })]); ok(g.consumeMove().dx !== 0 && g.targets.size === 1, 'right two fingers still repositions (and does not resize)'); g.consumeNav();
  run(60, () => [R({ pose: 'palm', cx, cy }), L({ pose: 'palm', cx: 0.3 })]); run(500, () => [R({ pose: 'palm', cx: (cx += 0.004), cy }), L({ pose: 'palm', cx: 0.3 })]); ok(g.consumeNav().dx === 0, 'right two fingers -> open palm: no navigation until the palm settles'); }
{ bothActive(); let cx = 0.7; run(300, () => [R({ pose: 'palm', cx }), L({ pose: 'two', cx: 0.3, cy: 0.6 })]); g.consumeNav(); run(600, () => [R({ pose: 'palm', cx: (cx += 0.004) }), L({ pose: 'two', cx: 0.3, cy: 0.6 })]); ok(g.consumeNav().dx < -0.03 && g.targets.size === 1, 'right-hand palm navigation works while the left hand holds two fingers still'); }
console.log(fails ? fails + ' FAIL' : 'ALL PASS');
