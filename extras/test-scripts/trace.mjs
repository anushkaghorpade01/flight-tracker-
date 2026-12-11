import fs from 'fs';
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
const d = JSON.parse(fs.readFileSync(process.argv[2])); const [a,b]=[+process.argv[3],+process.argv[4]]; const tri=(x)=>{const o=[];for(let i=0;i<x.length;i+=3)o.push({x:x[i],y:x[i+1],z:x[i+2]});return o;};
const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.(); const t0=d.frames[0].t; let last='';
for(const f of d.frames){ g.update(f.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),f.t); const s=(f.t-t0)/1000;
 for(const sd of['Right']){const i=g.info[sd],ch=g.channels[sd]; if(!i.seen||s<a||s>b)continue; const row=`${g.state}|armed ${ch.armed}|pose ${i.pose}|pinch ${i.pinch}|unc ${i.uncertain}|pau ${i.paused}`; if(row!==last){console.log(s.toFixed(2),row,`contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)} ${i.why}`); last=row;}}}
