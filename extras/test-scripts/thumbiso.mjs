import fs from 'fs';
const P=(a,i)=>({x:a[i*3],y:a[i*3+1],z:a[i*3+2]}); const D=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
const ids=[5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20]; const vals=[];
for(const f of process.argv.slice(2)){ const d=JSON.parse(fs.readFileSync(f));
 for(const fr of d.frames) for(const h of fr.h){ const w=h.wl; const size=D(P(w,9),P(w,0));
  const reachMax=Math.max(...[[8,5],[12,9],[16,13],[20,17]].map(([t,m])=>D(P(w,t),P(w,0))/D(P(w,m),P(w,0))));
  if(reachMax>=1.45) continue;
  const tip=P(w,4); const iso=Math.min(...ids.map(i=>D(tip,P(w,i))))/size; // nearest other-finger landmark
  const isoNoMcp=Math.min(...[6,7,8,10,11,12,14,15,16,18,19,20].map(i=>D(tip,P(w,i))))/size;
  vals.push([iso,isoNoMcp]); } }
const q=(a,p)=>a.slice().sort((x,y)=>x-y)[Math.min(a.length-1,Math.floor(p*a.length))];
for(const k of [0,1]){ const v=vals.map(x=>x[k]); console.log(k?'iso (no MCP)':'iso (all)','n',v.length,'p50',q(v,.5).toFixed(2),'p95',q(v,.95).toFixed(2),'p99',q(v,.99).toFixed(2),'max',Math.max(...v).toFixed(2)); }
