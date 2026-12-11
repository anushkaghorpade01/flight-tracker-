import { GestureController, CFG } from '../src/gestures.js';
import fs from 'fs';
const d = JSON.parse(fs.readFileSync(new URL('./fixtures/reference-pinches.json', import.meta.url)));
for (const [n, im] of Object.entries(d)) {
  if (!im.hands.length) { console.log(n.padEnd(9), 'MediaPipe: NO HAND FOUND'); continue; }
  for (const h of im.hands) {
    const g = new GestureController({ aspect: im.w / im.h }); let t = 0;
    for (let i = 0; i < 14; i++) { t += 33; g.update([h], t); }
    const side = g.sideByHand.get(h) ?? '?', i = g.info[side] ?? g.info.Left;
    console.log(n.padEnd(9), `mp=${h.label} ${h.score.toFixed(2)} -> ${side} via ${i.via}`, `pose=${i.pose}`.padEnd(11), `contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)}`, i.uncertain ? 'UNCERTAIN' : '', '|', i.why);
  }
}
const bad = Object.values(d).flatMap((im) => im.hands).length;
