import fs from 'fs';
const P=(a,i)=>({x:a[i*3],y:a[i*3+1],z:a[i*3+2]}); const D=(p,q)=>Math.hypot(p.x-q.x,p.y-q.y,p.z-q.z);
let n=0, hits=0, near=0; const detail=[];
for(const f of process.argv.slice(2)){ const d=JSON.parse(fs.readFileSync(f));
 for(const fr of d.frames) for(const h of fr.h){ n++; const w=h.wl; const size=D(P(w,9),P(w,0));
  const thumbOut=D(P(w,4),P(w,5))/size, thumbReach=D(P(w,4),P(w,0))/size, tipTip=D(P(w,4),P(w,8))/size, thumbMid=D(P(w,4),P(w,10))/size;
  const reachMax=Math.max(...[[8,5],[12,9],[16,13],[20,17]].map(([t,m])=>D(P(w,t),P(w,0))/D(P(w,m),P(w,0))));
  const rule = reachMax<1.45 && thumbOut>0.95 && thumbReach>1.3 && tipTip>0.9 && thumbMid>0.9;
  const loose = reachMax<1.45 && thumbOut>0.8 && tipTip>0.8;
  if(rule){hits++; detail.push({t:fr.t,thumbOut,thumbReach,tipTip,thumbMid,reachMax});} if(loose)near++; } }
console.log('frames',n,'strict rule hits',hits,'looser rule hits',near); console.log(detail.slice(0,8));
