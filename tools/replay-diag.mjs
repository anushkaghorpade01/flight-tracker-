// usage: node tools/replay-diag.mjs ~/Downloads/sky-diag-*.json
// Replays the raw hand landmarks of an exported session through the current gesture classifier and prints every pinch start/end
// with the measurements behind it, plus how long the hand spent in each pose.
import fs from 'fs';
import { GestureController } from '../src/gestures.js';
const d = JSON.parse(fs.readFileSync(process.argv[2]));
if (!d.frames?.length) { console.log('no raw frames in this export (older build)'); process.exit(0); }
const g = new GestureController({ aspect: d.meta.aspect ?? 16 / 9 }), tri = (a) => { const o = []; for (let i = 0; i < a.length; i += 3) o.push({ x: a[i], y: a[i + 1], z: a[i + 2] }); return o; };
g.state = 'active'; g.settle?.();   // the session was already summoned
const prev = { Left: {}, Right: {} }, dwell = {}, lastT = {};
let nav = { dx: 0, dy: 0 };
for (const f of d.frames) {
  g.update(f.h.map((h) => ({ landmarks: tri(h.lm), worldLandmarks: tri(h.wl), label: h.l, score: h.s })), f.t);
  const n = g.consumeNav(); nav.dx += n.dx; nav.dy += n.dy;
  for (const sd of ['Left', 'Right']) {
    const i = g.info[sd]; if (!i.seen) { prev[sd] = {}; continue; }
    dwell[`${sd} ${i.pose}`] = (dwell[`${sd} ${i.pose}`] ?? 0) + (f.t - (lastT[sd] ?? f.t)); lastT[sd] = f.t;
    const p = prev[sd];
    const tag = () => `${(f.t / 1000).toFixed(1)}s ${sd.padEnd(5)} contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)} pose ${i.pose} score ${i.score.toFixed(2)}`;
    if (i.pinch && !p.pinch) console.log('PINCH START', tag());
    if (!i.pinch && p.pinch) console.log('PINCH END  ', tag(), '|', i.why);
    if (i.paused && !p.paused) console.log('  paused    ', tag());
    if (i.uncertain && !p.uncertain) console.log('  uncertain ', tag(), i.raw);
    prev[sd] = { pinch: i.pinch, paused: i.paused, uncertain: i.uncertain };
  }
}
console.log('\ntime in each pose (s):', Object.fromEntries(Object.entries(dwell).map(([k, v]) => [k, +(v / 1000).toFixed(1)])));
console.log('navigation emitted (video heights): dx', nav.dx.toFixed(2), 'dy', nav.dy.toFixed(2));
