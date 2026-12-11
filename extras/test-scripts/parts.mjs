import fs from 'fs';
const d = JSON.parse(fs.readFileSync(process.argv[2])); const t0=d.frames[0].t;
const P=(a,i)=>({x:a[i*3],y:a[i*3+1],z:a[i*3+2]}); const D=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y,a.z-b.z);
function seg(p,a,b){const ab={x:b.x-a.x,y:b.y-a.y,z:b.z-a.z},ap={x:p.x-a.x,y:p.y-a.y,z:p.z-a.z};const L=ab.x*ab.x+ab.y*ab.y+ab.z*ab.z||1e-9;const t=Math.max(0,Math.min(1,(ap.x*ab.x+ap.y*ab.y+ap.z*ab.z)/L));return Math.hypot(p.x-a.x-ab.x*t,p.y-a.y-ab.y*t,p.z-a.z-ab.z*t);}
const [from,to]=[+process.argv[3],+process.argv[4]]; const rows=[];
for(const f of d.frames){const s=(f.t-t0)/1000; if(s<from||s>=to)continue; for(const h of f.h){const w=h.wl; const size=(()=>{let n=0;for(const [a,b] of [[0,5],[5,9],[9,13],[13,17],[0,17]])n+=D(P(w,a),P(w,b));return n/5*1;})();
 const tt=D(P(w,4),P(w,8))/size, s1=seg(P(w,4),P(w,7),P(w,8))/size, s2=1.15*seg(P(w,4),P(w,6),P(w,7))/size, s3=seg(P(w,8),P(w,3),P(w,4))/size;
 const l=h.lm; const t2=Math.hypot(l[12]-l[24],l[13]-l[25]);
 rows.push([s,h.l,tt,s1,s2,s3,t2]);}}
const avg=(i)=>rows.reduce((a,r)=>a+r[i],0)/rows.length;
console.log(`${from}-${to}s n=${rows.length}  tipTip3D ${avg(2).toFixed(2)}  thumbTip->indexDIP-tip seg ${avg(3).toFixed(2)}  thumbTip->PIP-DIP seg*1.15 ${avg(4).toFixed(2)}  indexTip->thumb seg ${avg(5).toFixed(2)}  image tip dist ${avg(6).toFixed(3)} (video widths)`);
