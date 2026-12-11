// run the real classifier over the real frames: how often is pose 'thumbs' reported?
import fs from 'fs';
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
let frames=0, thumbs=0; const by={};
for(const f of process.argv.slice(2)){ const d=JSON.parse(fs.readFileSync(f)); const tri=(a)=>{const o=[];for(let i=0;i<a.length;i+=3)o.push({x:a[i],y:a[i+1],z:a[i+2]});return o;};
 const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.();
 for(const fr of d.frames){ g.update(fr.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),fr.t); for(const sd of ['Left','Right']){ const i=g.info[sd]; if(!i.seen)continue; frames++; by[i.pose]=(by[i.pose]??0)+1; if(i.pose==='thumbs')thumbs++; } } }
console.log('hand-frames',frames,'classified thumbs',thumbs,by);
