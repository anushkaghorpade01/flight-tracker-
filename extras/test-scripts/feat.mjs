import fs from 'fs';
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
const d = JSON.parse(fs.readFileSync(process.argv[2])); const [a,b]=[+process.argv[3],+process.argv[4]]; const t0=d.frames[0].t;
const P=(w,i)=>({x:w[i*3],y:w[i*3+1],z:w[i*3+2]}); const D=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.(); let n=0;
const tri=(x)=>{const o=[];for(let i=0;i<x.length;i+=3)o.push({x:x[i],y:x[i+1],z:x[i+2]});return o;};
for(const f of d.frames){ const s=(f.t-t0)/1000; g.update(f.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),f.t);
 if(s<a||s>b||(n++%8))continue; const h=f.h.find(h=>h.l==='Left'); if(!h)continue; const w=h.wl, sz=D(P(w,9),P(w,0)); const i=g.info.Right;
 const f2=(v)=>(v/sz).toFixed(2);
 console.log(s.toFixed(2).padStart(6),i.pose.padEnd(6),'idxOut',i.indexOut.toFixed(2),'tipTip',f2(D(P(w,4),P(w,8))),'thumb->midPIP',f2(D(P(w,4),P(w,10))),'thumb->midTip',f2(D(P(w,4),P(w,12))),'thumb->idxMCP',f2(D(P(w,4),P(w,5))),'idxTip->idxMCP',f2(D(P(w,8),P(w,5))),'idxTip->wrist',f2(D(P(w,8),P(w,0))),'thumbTip->wrist',f2(D(P(w,4),P(w,0))),'midTip->idxTip',f2(D(P(w,12),P(w,8))));}
