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