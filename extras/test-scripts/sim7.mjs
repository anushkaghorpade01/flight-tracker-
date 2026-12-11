import { GestureController, CFG } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
CFG.navSide = 'Right'; CFG.zoomSide = 'Left'; CFG.swapHandedness = false; CFG.navMode = 'pinch';   // the convention these fixtures were written for
const ASPECT = 16 / 9;
// 3D hand layout in metres (x right, y down in the image plane, z away from camera)
const MCP = [[-0.03, -0.09], [-0.01, -0.095], [0.01, -0.09], [0.03, -0.08]];
function hand({ o = 0, side = 'Right', pose = 'palm', cx = 0.5, cy = 0.6, k = 1, yaw = 0, score = 0.95, labelOverride }) {
  const P = Array.from({ length: 21 }, () => [0, 0, 0]);
  const extended = { palm: [1, 1, 1, 1], pinch: [1, 0, 0, 0], fist: [0, 0, 0, 0], two: [1, 1, 0, 0], bud: [1, 1, 1, 1] }[pose];
  MCP.forEach(([x, y], f) => {
    const m = 5 + f * 4; P[m] = [x, y, 0];
    if (extended[f]) { P[m + 1] = [x, y - 0.045, 0]; P[m + 2] = [x, y - 0.07, 0]; P[m + 3] = [x, y - 0.09, 0]; }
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

const g = new GestureController({ aspect: ASPECT }); let t = 0;
const frame = (...hs) => { t += 33; g.update(hs, t); };
const run = (ms, f) => { for (let e = 0; e < ms; e += 33) frame(...[].concat(f(e))); };
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log(c ? 'PASS' : 'FAIL', m); };
const R = (o = {}) => hand({ side: 'Right', cx: 0.7, ...o }), L = (o = {}) => hand({ side: 'Left', cx: 0.3, ...o });
const poseOf = (h) => { const gg = new GestureController({ aspect: ASPECT }); return null; };

run(800, () => R({ pose: 'palm' })); g.settle();
g.targets.size = 1;
const z0 = g.targets.zoom;
console.log('--- REPOSITION (right hand, index + middle), pinch navigation mode');
run(1500, () => R({ pose: 'palm' })); g.unlock();
let cx = 0.5; run(400, () => R({ pose: 'two', cx })); ok(g.info.Right.mode === 'move', `two fingers start reposition (${g.info.Right.mode})`);
g.consumeMove(); let sx = 0; run(600, () => { cx += 0.1 / ASPECT / 18; return R({ pose: 'two', cx }); });
const mv = g.consumeMove(); ok(mv.dx < -0.05 && Math.abs(mv.dy) < 0.01 || mv.dx > 0.05, `hand travel -> relative displacement (dx ${mv.dx.toFixed(3)})`);
ok(g.targets.zoom === z0 && g.consumeNav().dx === 0, 'reposition leaves zoom and navigation alone');
run(66, () => R({ pose: 'palm', cx })); g.consumeMove(); let c2 = cx; run(500, () => R({ pose: 'palm', cx: (c2 -= 0.15 / ASPECT / 15) }));
ok(g.consumeMove().dx === 0, 'after release the hand moves freely without dragging the Earth');
run(400, () => R({ pose: 'two', cx: 0.5 })); run(100, () => R({ pose: 'two', cx: 0.5 })); g.consumeMove();
run(150, () => R({ pose: 'fist', cx: 0.5 })); run(300, () => R({ pose: 'fist', cx: 0.5 + 0.0 }));
ok(g.state === 'locked' && g.consumeMove().dx === 0, 'fist cancels pending reposition');
console.log(fails ? `${fails} FAIL` : 'ALL PASS');
