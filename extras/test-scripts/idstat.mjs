import fs from 'fs';
import { GestureController } from '/Users/anushkaghorpade/Desktop/sky-game/src/gestures.js';
const d = JSON.parse(fs.readFileSync(process.argv[2])); const tri=(a)=>{const o=[];for(let i=0;i<a.length;i+=3)o.push({x:a[i],y:a[i+1],z:a[i+2]});return o;};
const g=new GestureController({aspect:d.meta.aspect??16/9}); g.state='active'; g.settle?.();
const c={frames:0,hands:0,unc:0,conflict:0,viaTrack:0,viaGeo:0,viaLabel:0,sideChanges:0}; let prev=null;
for(const f of d.frames){ g.update(f.h.map(h=>({landmarks:tri(h.lm),worldLandmarks:tri(h.wl),label:h.l,score:h.s})),f.t); c.frames++;
 for(const o of g.lastIds){ c.hands++; if(o.uncertain)c.unc++; if(o.conflict)c.conflict++; c['via'+(o.src==='track'?'Track':o.src==='geometry'?'Geo':'Label')]++; }
 const key=g.lastIds.map(o=>o.side).join(); if(prev!==null&&key!==prev&&g.lastIds.length===1&&prev.split(',').length===1)c.sideChanges++; prev=key; }
console.log(process.argv[2].split('/').pop(), c);
