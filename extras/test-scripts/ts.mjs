import fs from 'fs';
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
const d = JSON.parse(fs.readFileSync(process.argv[2])); const tri=(a)=>{const o=[];for(let i=0;i<a.length;i+=3)o.push({x:a[i],y:a[i+1],z:a[i+2]});return o;};
const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.();
const rows={}; const t0=d.frames[0].t;
for(const f of d.frames){ g.update(f.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),f.t);
 for(const sd of['Left','Right']){const i=g.info[sd]; if(!i.seen)continue; const k=Math.floor((f.t-t0)/2000)*2; (rows[k]??={})[sd]=(rows[k][sd]??[]).concat([[i.contact,i.indexOut,i.pose,i.pinch]]);}}
const med=a=>a.slice().sort((x,y)=>x-y)[a.length>>1];
for(const [k,r] of Object.entries(rows)){ const parts=['Left','Right'].map(sd=>{const a=r[sd];if(!a)return sd+' -';const pc=a.filter(x=>x[3]).length;return `${sd} n${a.length} contact ${med(a.map(x=>x[0])).toFixed(2)} idxOut ${med(a.map(x=>x[1])).toFixed(2)} pinch ${(100*pc/a.length)|0}% poses ${[...new Set(a.map(x=>x[2]))].join('/')}`}); console.log(String(k).padStart(3)+'s',parts.join(' | '));}
