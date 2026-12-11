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
await ev(fs.readFileSync(process.env.TMPDIR + 'fixture2.mjs', 'utf8').replace('export { hand };','').replace(/^const ASPECT.*$/m, 'window.ASPECT = 16/9; const ASPECT = window.ASPECT;') + `
window.hand = hand; window.snap = () => { const d = window.__dbg(); return { lat: +(d.view.lat*180/Math.PI).toFixed(3), lng: +(-d.view.lng*180/Math.PI).toFixed(3), zoomT: +d.T.zoom.toFixed(2), zoom: +d.S.zoom.toFixed(2), size: +d.S.size.toFixed(3), sizeT: +d.T.size.toFixed(3), x: Math.round(d.S.x), y: Math.round(d.S.y), state: d.gc.state }; };
window.play = (ms, f) => new Promise((res) => { const t0 = performance.now(); const iv = setInterval(() => { const e = performance.now() - t0; if (e >= ms) { clearInterval(iv); res(); return; } window.__dbg().inject([].concat(f(e))); }, 33); });
0`);
await ev(`(() => {
  const real = window.fetch.bind(window); window.__calls = [];
  const AP = (iata, city, country, lat, lng) => ({ iata, icao: 'X' + iata, name: city + ' Airport', city, country, countryCode: 'XX', lat, lng });
  const D = [AP('LHR','London','United Kingdom',51.47,-0.45), AP('JFK','New York','United States',40.64,-73.78), AP('DXB','Dubai','United Arab Emirates',25.25,55.36), AP('SIN','Singapore','Singapore',1.36,103.99), AP('SYD','Sydney','Australia',-33.94,151.18), AP('GRU','Sao Paulo','Brazil',-23.43,-46.47)];
  window.fetch = (u, o) => { u = String(u); if (u.includes('/api/flights/nearby')) { window.__calls.push(u); const q = new URL(u, location.href).searchParams;
    const lat = +q.get('lat'), lng = +q.get('lng'); const cands = D.map((d, i) => ({ id: 'mock' + i, kind: 'live', capturedAt: new Date().toISOString(), callsign: 'MCK' + i, flightNumber: 'MK' + (100 + i), airline: { name: 'Mock Air', iata: 'MK', icao: 'MCK' }, aircraft: { icaoType: 'A359', description: 'Airbus A350-900', registration: null },
      position: { lat: lat + 0.3 + i * 0.1, lng: lng + 0.4 }, altitudeFt: 36000, groundSpeedKt: 480, headingDeg: 40 + i * 30, distanceKm: 30 + i, origin: AP('AAA','Origin' + i,'Nowhere',lat-5,lng-9), destination: d, attribution: ['mock'] }));
    return Promise.resolve(new Response(JSON.stringify({ ok: true, kind: 'live', capturedAt: new Date().toISOString(), radiusKm: 60, attribution: ['mock'], candidates: cands }), { status: 200, headers: { 'content-type': 'application/json' } })); }
    return real(u, o); };
  return 1; })()`);
await ev(`play(1200, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);   // summon
const st = () => ev('window.__game.game.state'); const wait = async (x, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await st()) === x) return true; await sleep(100); } return false; };
await ev(`window.__game.setMode('play')`);
await sleep(800);
(()=>{})('play mode shows location screen', (await st()) === 'location');
// choose a city through the search box
await ev(`(() => { const i = document.getElementById('g-search'); i.value = 'pune'; i.dispatchEvent(new Event('input')); return document.querySelectorAll('#g-results li').length; })()`).then((n) => (()=>{})('city search returns results', n > 0, n));
await ev(`document.querySelector('#g-results li').click()`);
(()=>{})('finding -> guessing', await wait('guessing'));
const clues = await ev(`document.getElementById('g-clues').innerText`);

(()=>{})('clue panel has airline, aircraft, altitude, speed, heading', /Mock Air/.test(clues) && /A350/.test(clues) && /36,000 ft/.test(clues) && /480 kt/.test(clues) && /Heading/.test(clues));
const domBefore = await ev(`document.body.innerText`);
(()=>{})('NO destination/origin leaks into the DOM before submission', !/London|New York|Dubai|Singapore|Sydney|Sao Paulo|Origin\d|Airport/.test(domBefore));
(()=>{})('question text', /Where is this plane going\?/.test(domBefore));
const shot = async (name) => { const r = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(process.env.TMPDIR + name, Buffer.from(r.result.data, 'base64')); };
await sleep(1500); await shot('g-guess.png');
await ev(`play(700, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);
await ev(`window.__game.game.submitNow()`);
await sleep(2500); await shot('g-reveal-mid.png');
await sleep(4500); await shot('g-reveal-end.png');
proc.kill(); process.exit(0);
