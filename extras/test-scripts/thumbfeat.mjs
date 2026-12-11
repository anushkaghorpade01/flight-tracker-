import fs from 'fs';
const files = process.argv.slice(2);
const P=(a,i)=>({x:a[i*3],y:a[i*3+1],z:a[i*3+2]}); const D=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const ang=(a,b,c)=>{const v1={x:a.x-b.x,y:a.y-b.y,z:a.z-b.z},v2={x:c.x-b.x,y:c.y-b.y,z:c.z-b.z};const d=v1.x*v2.x+v1.y*v2.y+v1.z*v2.z;return Math.acos(Math.max(-1,Math.min(1,d/(Math.hypot(v1.x,v1.y,v1.z)*Math.hypot(v2.x,v2.y,v2.z)||1e-9))))*180/Math.PI;};
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
const rows={};
for(const f of files){ const d=JSON.parse(fs.readFileSync(f)); const tri=(a)=>{const o=[];for(let i=0;i<a.length;i+=3)o.push({x:a[i],y:a[i+1],z:a[i+2]});return o;};
 const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.();
 for(const fr of d.frames){ g.update(fr.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),fr.t);
  for(const h of fr.h){ const w=h.wl; const sd=g.sideByHand.size?[...g.sideByHand.values()][0]:'?'; const side=g.lastIds.find(o=>o.raw===h.l)?.side??'?'; const pose=g.info[side]?.pose??'none';
   const size=D(P(w,9),P(w,0)); const f2={ipAng:ang(P(w,2),P(w,3),P(w,4)), mcpAng:ang(P(w,1),P(w,2),P(w,3)), thumbOut:D(P(w,4),P(w,5))/size, thumbReach:D(P(w,4),P(w,0))/size, tipTip:D(P(w,4),P(w,8))/size, thumbMid:D(P(w,4),P(w,10))/size,
     reachMax:Math.max(...[[8,5],[12,9],[16,13],[20,17]].map(([t,m])=>D(P(w,t),P(w,0))/D(P(w,m),P(w,0))))};
   (rows[pose]??=[]).push(f2); } } }
const q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(p*a.length))];
for(const [pose,a] of Object.entries(rows)){ console.log(pose.padEnd(7),'n',a.length); for(const k of ['ipAng','mcpAng','thumbOut','thumbReach','tipTip','thumbMid','reachMax']){ const v=a.map(x=>x[k]); console.log('   ',k.padEnd(10),'p5',q(v,.05).toFixed(2),'p50',q(v,.5).toFixed(2),'p95',q(v,.95).toFixed(2),'max',Math.max(...v).toFixed(2)); } }
