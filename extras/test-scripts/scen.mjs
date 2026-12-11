// usage: node scen.mjs "<query>" [secs]  -> both hands injected (right drags, left zooms) while the real tracker runs on the fake 60 fps camera
import { spawn } from 'child_process'; import fs from 'fs';
const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', port = 9500 + Math.floor(Math.random() * 300), secs = +process.argv[3] || 25;
const proc = spawn(CH, ['--headless=new', '--no-sandbox', '--use-fake-device-for-media-stream=fps=60', '--use-fake-ui-for-media-stream', '--window-size=1600,1000', `--remote-debugging-port=${port}`, '--user-data-dir=' + process.env.TMPDIR + 'scen' + port, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = {}; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) pend[d.id](d); if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => (await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })).result.result?.value;
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: `http://localhost:5173/?${process.argv[2]}` }); await sleep(12000);
await ev(fs.readFileSync(process.env.TMPDIR + 'fixture.js', 'utf8').replace(/^const ASPECT.*$/m, 'const ASPECT = 16/9;') + `
window.__ft=[];window.__last=0;(function f(t){ if(window.__last) window.__ft.push(t-window.__last); window.__last=t; requestAnimationFrame(f)})(performance.now());
window.__minmax=[1e9,0]; window.__t0=performance.now();
setInterval(()=>{ const e=(performance.now()-window.__t0)/1000, d=window.__dbg();
  const cx=0.5+0.15*Math.sin(e*1.3), k=1+0.25*Math.sin(e*0.9);
  d.inject([hand({side:'Right',cx:0.7,pose:'pinch',cx:cx}), hand({side:'Left',cx:0.3,pose:'pinch',k:k})]); const n=d.tiled.stats.tiles; window.__minmax=[Math.min(window.__minmax[0],n),Math.max(window.__minmax[1],n)]; },33); 0`);
await sleep(secs * 1000);
const r = await ev(`(()=>{const d=window.__dbg(),ft=window.__ft.slice().sort((a,b)=>a-b),n=ft.length,avg=ft.reduce((a,b)=>a+b,0)/n,t=d.tracker.stats,q=d.quality();return {fps:+(1000/avg).toFixed(1),p99:+ft[Math.floor(n*.99)].toFixed(1),over25:ft.filter(x=>x>25).length,infer:+t.inferMs.toFixed(1),trk:+t.trackHz.toFixed(1),cam:+t.camHz.toFixed(0),mode:t.mode+'/'+t.delegate,tiles:d.tiled.stats.tiles,tilesRange:window.__minmax,cap:d.tiled.maxBacking,budget:d.tiled.maxMeshes,flushes:d.tiled.stats.flushes,zoom:+d.S.zoom.toFixed(0),size:+d.S.size.toFixed(2),state:d.gc.state,q:q&&{level:q.level,base:+q.baseHz.toFixed(1),changes:q.changes,detail:+q.detail.toFixed(2)}}})()`);
console.log(JSON.stringify(r)); proc.kill(); process.exit(0);
