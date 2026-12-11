import { GestureController, CFG } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
import fs from 'fs';
let src = fs.readFileSync(process.env.TMPDIR + '/fixture.js', 'utf8');
src = src.replace("fist: [0, 0, 0, 0],", "fist: [0, 0, 0, 0], thumbs: [0, 0, 0, 0],").replace("else if (pose === 'fist') P[4]", "else if (pose === 'thumbs') P[4] = [-0.065, -0.165, -0.005];\n  else if (pose === 'fist') P[4]");
fs.writeFileSync(process.env.TMPDIR + '/fixture2.mjs', src + '\nexport { hand };');
const { hand } = await import(process.env.TMPDIR + '/fixture2.mjs');
CFG.swapHandedness = false;
for (const side of ['Right', 'Left']) for (const pose of ['thumbs', 'fist', 'pinch', 'palm', 'two']) for (const yaw of [0, 0.6, -0.6]) {
  const g = new GestureController({ aspect: 16 / 9 }); let last;
  for (let i = 0; i < 20; i++) { g.update([hand({ side, pose, yaw })], i * 33); last = g.info[side].pose; }
  console.log(side, pose.padEnd(7), 'yaw', yaw, '->', last, 'thumbOut', g.info[side].thumbOut?.toFixed(2));
}
