import { GestureController, CFG } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
CFG.navSide = 'Right'; CFG.zoomSide = 'Left'; CFG.swapHandedness = false; CFG.navMode = 'pinch';   // the convention these fixtures were written for
const ASPECT = 16 / 9;
// 3D hand layout in metres (x right, y down in the image plane, z away from camera)
const MCP = [[-0.03, -0.09], [-0.01, -0.095], [0.01, -0.09], [0.03, -0.08]];
function hand({ side = 'Right', pose = 'palm', cx = 0.5, cy = 0.6, k = 1, yaw = 0, score = 0.95, labelOverride }) {
  const P = Array.from({ length: 21 }, () => [0, 0, 0]);
  const extended = { palm: [1, 1, 1, 1], pinch: [1, 0, 0, 0], fist: [0, 0, 0, 0] }[pose];
  MCP.forEach(([x, y], f) => {
    const m = 5 + f * 4; P[m] = [x, y, 0];
    if (extended[f]) { P[m + 1] = [x, y - 0.045, 0]; P[m + 2] = [x, y - 0.07, 0]; P[m + 3] = [x, y - 0.09, 0]; }
    else { P[m + 1] = [x, y - 0.02, -0.025]; P[m + 2] = [x, y + 0.01, -0.04]; P[m + 3] = [x, y + 0.03, -0.02]; }
  });
  if (pose === 'pinch') P[4] = [P[8][0] + 0.008, P[8][1] + 0.006, P[8][2] - 0.01];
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
const g = new GestureController({ aspect: ASPECT }); let t = 0;
const frame = (...hs) => { t += 33; g.update(hs, t); };
const run = (ms, f) => { for (let e = 0; e < ms; e += 33) frame(...[].concat(f(e))); };
const ok = (c, m) => console.log(c ? 'PASS' : 'FAIL', m);
let navSum = { dx: 0, dy: 0 };
const drain = () => { const n = g.consumeNav(); navSum.dx += n.dx; navSum.dy += n.dy; return n; };
const R = (o = {}) => hand({ side: 'Right', cx: 0.7, ...o }), L = (o = {}) => hand({ side: 'Left', cx: 0.3, ...o });

// ---- summon (either hand), fixed afterwards
run(800, () => R({ pose: 'palm' })); ok(g.state === 'follow', `open palm summons -> ${g.state}`);
g.settle(); ok(g.state === 'active', 'settled -> active');
run(300, () => R({ pose: 'palm' })); ok(g.info.Right.pinch === false && g.state === 'active', 'palm does nothing once active');

console.log('--- RIGHT HAND only');
// pinch then drag to screen-left by 0.12 vh (raw x increases)
run(400, () => R({ pose: 'pinch', cx: 0.5 })); drain(); navSum = { dx: 0, dy: 0 };
ok(g.info.Right.active, 'pinch held + settled');
let cx = 0.5; run(700, () => R({ pose: 'pinch', cx: (cx += 0.12 / ASPECT / 21) }));
drain(); console.log(`  drag LEFT 0.12 vh -> nav dx ${navSum.dx.toFixed(3)} dy ${navSum.dy.toFixed(3)} (expect dx<0 = surface left = east, dy 0)`);
ok(navSum.dx < -0.09 && Math.abs(navSum.dy) < 1e-6, 'left drag -> east, no diagonal');
// release: stops immediately
run(150, () => R({ pose: 'palm', cx })); drain(); navSum = { dx: 0, dy: 0 };
let cx2 = cx; run(600, () => R({ pose: 'palm', cx: (cx2 -= 0.2 / ASPECT / 18) })); drain();
ok(Math.abs(navSum.dx) < 1e-9 && !g.info.Right.pinch, 'after release: moving hand (even back to start) has no effect');
// down
cx = 0.5; let cy = 0.4; run(300, () => R({ pose: 'pinch', cx, cy })); drain(); navSum = { dx: 0, dy: 0 };
run(600, () => R({ pose: 'pinch', cx, cy: (cy += 0.1 / 18) })); drain();
console.log(`  drag DOWN 0.10 vh -> dy ${navSum.dy.toFixed(3)} dx ${navSum.dx.toFixed(3)}`);
ok(navSum.dy > 0.07 && Math.abs(navSum.dx) < 1e-6, 'down drag -> dy>0 (north)');
// diagonal 0.10 x, 0.04 y
run(150, () => R({ pose: 'palm', cx, cy })); run(300, () => R({ pose: 'pinch', cx, cy })); drain(); navSum = { dx: 0, dy: 0 };
run(600, () => R({ pose: 'pinch', cx: (cx -= 0.1 / ASPECT / 18), cy: (cy += 0.04 / 18) })); drain();
console.log(`  diagonal -> dx ${navSum.dx.toFixed(3)} dy ${navSum.dy.toFixed(3)}`);
ok(navSum.dx > 0.07 && Math.abs(navSum.dy) < 1e-6, 'dominant axis only (hand right -> dx>0)');
// jitter at rest: tiny noise must not move
run(150, () => R({ pose: 'palm', cx, cy })); run(300, () => R({ pose: 'pinch', cx, cy })); drain(); navSum = { dx: 0, dy: 0 };
run(1000, (e) => R({ pose: 'pinch', cx: cx + 0.0004 * Math.sin(e), cy: cy + 0.0004 * Math.cos(e * 1.3) })); drain();
ok(Math.hypot(navSum.dx, navSum.dy) < 0.004, `jitter ignored (total ${Math.hypot(navSum.dx, navSum.dy).toFixed(4)} vh)`);
// tracking jump ignored
run(150, () => R({ pose: 'palm', cx, cy })); run(300, () => R({ pose: 'pinch', cx, cy })); drain(); navSum = { dx: 0, dy: 0 };
frame(R({ pose: 'pinch', cx: cx + 0.4, cy })); frame(R({ pose: 'pinch', cx, cy })); drain();
ok(Math.abs(navSum.dx) < 0.01, 'single-frame tracking jump ignored');
ok(g.info.Left.seen === false, 'left hand not involved; zoom unchanged = ' + g.targets.zoom);

console.log('--- LEFT HAND only');
run(150, () => L({ pose: 'palm' })); const z0 = g.targets.zoom;
run(400, () => L({ pose: 'pinch', k: 1 })); ok(g.info.Left.active, 'left pinch held');
// move toward the camera: scale 1 -> 1.5 over 1.2 s
let k = 1; run(1300, () => L({ pose: 'pinch', k: (k = Math.min(1.5, k + 0.012)) }));
console.log(`  hand 1.5x closer -> zoom ${g.targets.zoom.toFixed(2)} (depth rel ${g.info.Left.depth.toFixed(2)})`);
ok(g.targets.zoom > 2.4, 'toward camera zooms in (1.5x closer = 1.5^2.9 = 3.2x)');
run(600, () => L({ pose: 'pinch', k: 1.5 })); const zIn = g.targets.zoom;
// lateral/vertical movement ignored
let lx = 0.5; run(700, () => L({ pose: 'pinch', k: 1.5, cx: (lx += 0.004), cy: 0.6 - (lx - 0.5) * 0.5 })); 
ok(Math.abs(Math.log(g.targets.zoom / zIn)) < 0.05, `lateral/vertical movement ignored (${zIn.toFixed(2)} -> ${g.targets.zoom.toFixed(2)})`);
// orientation change (yaw 40deg) at constant depth must not zoom
const zA = g.targets.zoom; let yw = 0; run(800, () => L({ pose: 'pinch', k: 1.5, yaw: (yw = Math.min(0.7, yw + 0.03)) }));
console.log(`  yaw ${(yw * 57.3).toFixed(0)} deg at constant depth: zoom ${zA.toFixed(2)} -> ${g.targets.zoom.toFixed(2)}`);
ok(Math.abs(Math.log(g.targets.zoom / zA)) < 0.25, 'orientation compensated (no large spurious zoom)');
// release freezes, further motion ignored; new pinch = new baseline
run(150, () => L({ pose: 'palm', k: 1.5, yaw: 0 })); const zF = g.targets.zoom;
let kk = 1.5; run(600, () => L({ pose: 'palm', k: (kk -= 0.02) }));
ok(g.targets.zoom === zF, `release freezes zoom (${zF.toFixed(2)})`);
run(400, () => L({ pose: 'pinch', k: kk })); ok(Math.abs(g.targets.zoom - zF) < 1e-9, 'new pinch: no jump (fresh depth baseline)');
let kc = kk; run(1000, () => L({ pose: 'pinch', k: (kc = Math.max(0.7, kc - 0.01)) })); console.log(`  hand away -> zoom ${g.targets.zoom.toFixed(2)}`);
ok(g.targets.zoom < zF, 'away from camera zooms out');
run(150, () => L({ pose: 'palm', k: kc }));

console.log('--- BOTH hands simultaneously');
run(300, () => [R({ pose: 'pinch', cx: 0.7, cy: 0.5 }), L({ pose: 'pinch', cx: 0.3, k: 1 })]); drain(); navSum = { dx: 0, dy: 0 };
const zB = g.targets.zoom; let rx = 0.7, lk = 1;
run(800, () => [R({ pose: 'pinch', cx: (rx -= 0.003), cy: 0.5 }), L({ pose: 'pinch', cx: 0.3, k: (lk += 0.01) })]); drain();
ok(g.info.Right.active && g.info.Left.active, 'both active');
ok(navSum.dx > 0.03 && g.targets.zoom > zB * 1.3, `right navigates (dx ${navSum.dx.toFixed(3)}), left zooms (${zB.toFixed(1)} -> ${g.targets.zoom.toFixed(1)}) at once`);
// right releases, left keeps going
run(200, () => [R({ pose: 'palm', cx: rx, cy: 0.5 }), L({ pose: 'pinch', cx: 0.3, k: lk })]);
ok(!g.info.Right.pinch && g.info.Left.pinch, 'independent pinch states');

console.log('--- HANDEDNESS');
run(150, () => []); // nothing
run(400, () => [R({ pose: 'palm', score: 0.5 })]); ok(g.info.Right.uncertain && !g.info.Right.active, 'low classifier confidence and no 3D evidence -> paused');
run(400, () => [R({ pose: 'pinch', score: 0.5 })]); ok(!g.info.Right.uncertain, 'low classifier confidence but the 3D chirality agrees -> identified');
run(400, () => [R({ pose: 'pinch', labelOverride: 'Left' }), L({ pose: 'pinch', labelOverride: 'Left' })]);
ok(g.info.Right.seen && !g.info.Right.uncertain && g.info.Right.raw === 'Left' && g.info.Left.seen && !g.info.Left.uncertain, 'right hand mislabelled Left keeps its identity (continuity + 3D chirality); not handed to the left hand');
// mid-gesture label flip: right hand suddenly labelled as left must NOT drive zoom
run(150, () => [R({ pose: 'palm' })]); run(500, () => [R({ pose: 'pinch' })]); const zH = g.targets.zoom;
run(600, (e) => [hand({ side: 'Right', pose: 'pinch', cx: 0.7, labelOverride: 'Right', k: 1 + e / 2000 })]);   // flips to anatomical Left
ok(Math.abs(g.targets.zoom - zH) < 1e-9, 'label flip mid-gesture: right hand does not start zooming (fresh baseline + age wait)');

t += 2500;   // quarantine over
console.log('--- FIST lock');
run(300, () => [R({ pose: 'palm' })]);
run(300, () => [R({ pose: 'pinch', cx: 0.5 })]); drain();
run(200, () => [R({ pose: 'fist', cx: 0.5 })]); ok(g.state === 'locked' && g.consumeLock(), 'fist locks');
ok(drain().dx === 0, 'pending navigation cancelled');
const zL = g.targets.zoom;
run(1000, () => [L({ pose: 'pinch', k: 1 }), R({ pose: 'pinch', cx: 0.5 })]);   // pinching right after the fist (opening-fist transients): ignored
ok(g.state === 'locked' && g.targets.zoom === zL && !g.info.Right.active, 'held pinch right after lock is ignored (needs a fresh pinch)');
run(400, () => [L({ pose: 'palm' }), R({ pose: 'palm' })]); run(400, () => [R({ pose: 'pinch', cx: 0.5 })]);
ok(g.state === 'active' && g.info.Right.pinch, 'open, then fresh pinch resumes');
// fist by the left hand locks too
run(200, () => [L({ pose: 'fist' })]); ok(g.state === 'locked', 'left fist also locks');

console.log('--- LOST');
g.lost(); ok(g.info.Right.pinch === false && g.consumeNav().dx === 0, 'tracking lost: everything paused');

console.log('--- STREET edge gestures');
{
  const g2 = new GestureController({ aspect: ASPECT }); let tt = 0;
  const fr = (...hs) => { tt += 33; g2.update(hs, tt); };
  const rn = (ms, f) => { for (let e = 0; e < ms; e += 33) fr(...[].concat(f(e))); };
  rn(800, () => hand({ side: 'Right', cx: 0.7, pose: 'palm' })); g2.settle();
  CFG.zoomMin = 1; CFG.zoomMax = 24; CFG.depthGain = undefined;
  g2.ctx = { mode: 'earth', canEnter: true };
  // first pinch: zoom to the cap -> must NOT enter
  let kk2 = 1; rn(600, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: 1 })); rn(3500, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: (kk2 = Math.min(3.6, kk2 + 0.02)) }));
  ok(g2.targets.zoom >= 23.9 && g2.consumeEdge() === null, `first pinch reaches the cap (${g2.targets.zoom.toFixed(1)}) without entering`);
  rn(150, () => hand({ side: 'Left', cx: 0.3, pose: 'palm', k: kk2 }));
  // fresh pinch at the cap, push closer -> enter
  let k3 = 1; rn(500, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: 1 })); rn(900, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: (k3 = Math.min(1.5, k3 + 0.015)) }));
  ok(g2.consumeEdge() === 'in', 'second deliberate pinch pushed closer -> enter street');
  // no imagery => no entry
  rn(150, () => hand({ side: 'Left', cx: 0.3, pose: 'palm' })); g2.ctx = { mode: 'earth', canEnter: false };
  rn(500, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: 1 })); k3 = 1; rn(900, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: (k3 = Math.min(1.5, k3 + 0.015)) }));
  ok(g2.consumeEdge() === null, 'no imagery near crosshair: stays in satellite mode');
  // street: zoom 1..8; fully out + fresh outward pinch -> exit
  rn(150, () => hand({ side: 'Left', cx: 0.3, pose: 'palm' }));
  CFG.zoomMin = 1; CFG.zoomMax = 8; CFG.depthGain = Math.log(8) / Math.log(CFG.depthRange); g2.targets.zoom = 1; g2.ctx = { mode: 'street', canEnter: false };
  let k4 = 1; rn(500, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: 1 })); rn(900, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: (k4 = Math.max(0.65, k4 - 0.015)) }));
  ok(g2.consumeEdge() === 'out', 'zoomed out + fresh outward pinch -> back to satellite');
  // zoomed in street: outward pinch zooms out normally, no exit
  rn(150, () => hand({ side: 'Left', cx: 0.3, pose: 'palm' })); g2.targets.zoom = 4;
  k4 = 1; rn(500, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: 1 })); rn(600, () => hand({ side: 'Left', cx: 0.3, pose: 'pinch', k: (k4 = Math.max(0.8, k4 - 0.015)) }));
  ok(g2.consumeEdge() === null && g2.targets.zoom < 4, 'not at the limit: outward just zooms out');
  // fist cancels any edge
  rn(300, () => hand({ side: 'Left', cx: 0.3, pose: 'fist' })); ok(g2.consumeEdge() === null && g2.state === 'locked', 'fist locks');
}
