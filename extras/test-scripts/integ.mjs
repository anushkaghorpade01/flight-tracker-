import { spawn } from 'child_process'; import fs from 'fs';
const CH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', port = 9100 + Math.floor(Math.random() * 300);
const proc = spawn(CH, ['--headless=new', '--no-sandbox', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--window-size=1280,800', `--remote-debugging-port=${port}`, '--user-data-dir=' + process.env.TMPDIR + 'integ' + port, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets; for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.length) break; } catch {} await sleep(250); }
const ws = new WebSocket(targets.find((t) => t.type === 'page').webSocketDebuggerUrl); await new Promise((r) => (ws.onopen = r));
let id = 0; const pend = {}; ws.onmessage = (m) => { const d = JSON.parse(m.data); if (d.id && pend[d.id]) pend[d.id](d); if (d.method === 'Runtime.exceptionThrown') console.log('EXC', d.params.exceptionDetails.exception?.description?.slice(0, 300)); };
const send = (method, params = {}) => new Promise((r) => { const i = ++id; pend[i] = r; ws.send(JSON.stringify({ id: i, method, params })); });
const ev = async (expression) => { const r = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) console.log('ERR', JSON.stringify(r.result.exceptionDetails).slice(0, 300)); return r.result.result.value; };
await send('Runtime.enable'); await send('Page.enable');
await send('Page.navigate', { url: process.argv[2] }); await sleep(9000);
await ev(fs.readFileSync(process.env.TMPDIR + 'fixture.js', 'utf8').replace(/^const ASPECT.*$/m, 'window.ASPECT = 16/9; const ASPECT = window.ASPECT;') + `
window.hand = hand; window.snap = () => { const d = window.__dbg(); return { lat: +(d.view.lat*180/Math.PI).toFixed(3), lng: +(-d.view.lng*180/Math.PI).toFixed(3), zoomT: +d.T.zoom.toFixed(2), zoom: +d.S.zoom.toFixed(2), size: +d.S.size.toFixed(3), sizeT: +d.T.size.toFixed(3), x: Math.round(d.S.x), y: Math.round(d.S.y), state: d.gc.state }; };
window.play = (ms, f) => new Promise((res) => { const t0 = performance.now(); const iv = setInterval(() => { const e = performance.now() - t0; if (e >= ms) { clearInterval(iv); res(); return; } window.__dbg().inject([].concat(f(e))); }, 33); });
0`);
const out = [];
const check = (name, ok, extra) => { out.push(`${ok ? 'PASS' : 'FAIL'} ${name} ${extra ?? ''}`); };
const R = (o) => `window.hand({ side: 'Right', cx: 0.7, ${o} })`, L = (o) => `window.hand({ side: 'Left', cx: 0.3, ${o} })`;
await ev(`play(900, () => ${R("pose:'palm'")})`);
let s0 = await ev('snap()'); out.push('start ' + JSON.stringify(s0));
// --- navigation: drag left (east), release, return hand, repeated pinches
await ev(`play(500, () => ${R("pose:'pinch', cx:0.5")})`);
let cx = 0; await ev(`(async()=>{ let cx=0.5; await play(900, () => ${R("pose:'pinch', cx: (cx += 0.0035)")}); })()`);
let s1 = await ev('snap()'); out.push('after drag(+x hand = screen left) ' + JSON.stringify(s1));
await ev(`play(150, () => ${R("pose:'palm', cx:0.8")})`);
const s2a = await ev('snap()');
await ev(`(async()=>{ let cx=0.8; await play(900, () => ${R("pose:'palm', cx: (cx -= 0.0035)")}); })()`);
const s2 = await ev('snap()'); check('release then hand returns: Earth does not move', Math.abs(s2.lng - s2a.lng) < 0.01 && Math.abs(s2.lat - s2a.lat) < 0.01, `${s2a.lng}->${s2.lng}`);
// repeated pinches (same direction) never go backwards
const lngs = [s2.lng]; for (let k = 0; k < 4; k++) { await ev(`play(150, () => ${R("pose:'palm', cx:0.5")})`); await ev(`play(400, () => ${R("pose:'pinch', cx:0.5")})`); await ev(`(async()=>{ let cx=0.5; await play(500, () => ${R("pose:'pinch', cx: (cx += 0.0035)")}); })()`); await ev(`play(150, () => ${R("pose:'palm', cx:0.7")})`); lngs.push((await ev('snap()')).lng); }
const dl = lngs.slice(1).map((v, i) => v - lngs[i]);
check('repeated pinch-drags all move the same way (no backwards steps)', dl.every((d) => d > 0.05 || d < -0.05) && dl.every((d) => Math.sign(d) === Math.sign(dl[0])), JSON.stringify(dl.map((d) => +d.toFixed(2))));
// --- zoom (left hand)
const z0 = (await ev('snap()'));
await ev(`play(500, () => ${L("pose:'pinch', k:1")})`);
await ev(`(async()=>{ let k=1; await play(900, () => ${L("pose:'pinch', k: (k += 0.012)")}); })()`);
const z1 = await ev('snap()'); check('left pinch + push closer zooms in', z1.zoomT > z0.zoomT * 1.5, `${z0.zoomT} -> ${z1.zoomT}`);
check('zoom leaves position/size/lat/lng alone', z1.size === z0.size && z1.x === z0.x && z1.y === z0.y && Math.abs(z1.lat - z0.lat) < 0.01 && Math.abs(z1.lng - z0.lng) < 0.01);
await ev(`play(150, () => ${L("pose:'palm', k:1.4")})`);
// --- resize: left hand, index + middle, move up / down
const r0 = await ev('snap()');
await ev(`play(450, () => ${L("pose:'two', cx:0.3, cy:0.6")})`);
await ev(`(async()=>{ let cy=0.6; await play(1000, () => ${L("pose:'two', cx:0.3, cy: (cy -= 0.004)")}); })()`);
const r1 = await ev('snap()'); check('left two fingers up enlarges the window', r1.sizeT > r0.sizeT * 1.4, `${r0.sizeT} -> ${r1.sizeT}`);
check('resize leaves zoom, lat/lng, position unchanged', r1.zoomT === r0.zoomT && Math.abs(r1.lat - r0.lat) < 0.01 && Math.abs(r1.lng - r0.lng) < 0.01 && r1.x === r0.x && r1.y === r0.y, JSON.stringify(r1));
await ev(`play(200, () => ${L("pose:'palm', cx:0.3, cy:0.3")})`);
await ev(`play(450, () => ${L("pose:'two', cx:0.3, cy:0.3")})`);
await ev(`(async()=>{ let cy=0.3; await play(1000, () => ${L("pose:'two', cx:0.3, cy: (cy += 0.004)")}); })()`);
const r2 = await ev('snap()'); check('left two fingers down shrinks it', r2.sizeT < r1.sizeT * 0.75, `${r1.sizeT} -> ${r2.sizeT}`);
await ev(`play(300, () => ${L("pose:'palm', cx:0.3, cy:0.6")})`);
// --- reposition
await ev(`play(150, () => ${R("pose:'palm', cx:0.5")})`);
const p0 = await ev('snap()');
await ev(`play(450, () => ${R("pose:'two', cx:0.5")})`); out.push('two-phase ' + await ev('JSON.stringify({m:window.__dbg().gc.info.Right.mode,s:window.__dbg().gc.state,seen:window.__dbg().gc.info.Right.seen,unc:window.__dbg().gc.info.Right.uncertain})'));
await ev(`(async()=>{ let cx=0.5; await play(800, () => ${R("pose:'two', cx: (cx += 0.003)")}); })()`);
await sleep(300);
const p1 = await ev('snap()'); check('index+middle drag moves the Earth (hand right -> screen left, mirrored)', Math.abs(p1.x - p0.x) > 60 && Math.abs(p1.y - p0.y) < 5, `${p0.x},${p0.y} -> ${p1.x},${p1.y}`);
check('reposition leaves zoom, size, lat/lng unchanged', p1.zoomT === p0.zoomT && p1.sizeT === p0.sizeT && Math.abs(p1.lat - p0.lat) < 0.01 && Math.abs(p1.lng - p0.lng) < 0.01);
// --- fist freezes everything mid-gesture
await ev(`play(150, () => ${R("pose:'palm', cx:0.5")})`);
await ev(`play(500, () => ${R("pose:'pinch', cx:0.5")})`);
await ev(`(async()=>{ let cx=0.5; await play(1000, (e) => e < 700 ? ${R("pose:'pinch', cx: (cx += 0.0035)")} : ${R("pose:'fist', cx: 0.6")}); })()`);
const f1 = await ev('snap()'); await sleep(600); const f2 = await ev('snap()');
check('fist: locked', f1.state === 'locked', f1.state);
check('fist: state frozen exactly afterwards', JSON.stringify(f1) === JSON.stringify(f2), `${JSON.stringify(f1)} vs ${JSON.stringify(f2)}`);
const frozenLng = f2.lng; await ev(`(async()=>{ let cx=0.5; await play(600, () => ${R("pose:'palm', cx: (cx += 0.0035)")}); })()`); 
check('after fist moving the hand does nothing', (await ev('snap()')).lng === frozenLng);
console.log(out.join('\n')); proc.kill(); process.exit(0);
