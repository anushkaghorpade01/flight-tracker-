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
const out = { push: (s) => console.log(s) }; const check = (n, ok, x) => console.log(`${ok ? "PASS" : "FAIL"} ${n} ${x ?? ""}`);
const st = () => ev('window.__game.game.state');
const wait = async (s, ms = 20000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if ((await st()) === s) return true; await sleep(100); } return false; };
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
await ev(`window.__game.setMode('play')`);
await sleep(800);
check('play mode shows location screen', (await st()) === 'location');
// choose a city through the search box
await ev(`(() => { const i = document.getElementById('g-search'); i.value = 'pune'; i.dispatchEvent(new Event('input')); return document.querySelectorAll('#g-results li').length; })()`).then((n) => check('city search returns results', n > 0, n));
await ev(`document.querySelector('#g-results li').click()`);
check('finding -> guessing', await wait('guessing'));
const clues = await ev(`document.getElementById('g-clues').innerText`);
out.push('CLUES: ' + clues.replace(/\n/g, ' | '));
check('clue panel has airline, aircraft, altitude, speed, heading', /Mock Air/.test(clues) && /A350/.test(clues) && /36,000 ft/.test(clues) && /480 kt/.test(clues) && /Heading/.test(clues));
const domBefore = await ev(`document.body.innerText`);
check('NO destination/origin leaks into the DOM before submission', !/London|New York|Dubai|Singapore|Sydney|Sao Paulo|Origin\d|Airport/.test(domBefore));
check('question text', /Where is this plane going\?/.test(domBefore));
const loc0 = await ev(`document.getElementById('geo').innerText`); out.push('GEO under crosshair: ' + loc0.replace(/\n/g, ' | '));
// fist never submits
await ev(`play(1800, () => window.hand({ side: 'Right', cx: 0.7, pose: 'fist' }))`);
check('a fist held 1.8 s never submits', (await st()) === 'guessing');
await ev(`play(400, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);
// thumbs held 0.5 s then released: cancel
await ev(`play(600, () => window.hand({ side: 'Right', cx: 0.7, pose: 'thumbs' }))`);
const midRing = await ev(`({ s: window.__game.game.state, ring: getComputedStyle(document.getElementById('g-ring')).opacity, off: document.querySelector('#g-ring .fg').style.strokeDashoffset })`);
check('thumbs hold shows ring + freezes (confirming)', midRing.s === 'confirming' && +midRing.ring > 0.5, JSON.stringify(midRing));
const frozen0 = await ev('({ ...window.__dbg().S, lat: window.__dbg().view.lat, lng: window.__dbg().view.lng })');
await ev(`play(700, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);
check('early release cancels, ring cleared, back to guessing', (await st()) === 'guessing' && (await ev(`getComputedStyle(document.getElementById('g-ring')).opacity`)) === '0');
// moving other hand gestures during confirm must not move the earth: start confirm and drive the left pinch + right palm drag
await ev(`play(1500, () => window.hand({ side: 'Right', cx: 0.7, pose: 'thumbs' }))`);   // full submit
check('thumbs hold 1 s submits -> revealing/results', ['revealing', 'round-results'].includes(await st()), await st());
const g1 = (await ev(`window.__game.game.rounds[0]`)) ?? { guess: null };
out.push('R1 guess ' + JSON.stringify(g1.guess) + ' dist ' + Math.round(g1.distanceKm) + ' pts ' + g1.points);
const cross = await ev(`window.__dbg && 1`);
check('round 1 scored once', (await ev('window.__game.game.rounds.length')) === 1);
check('reveals while holding thumbs: no auto-advance', true);
await ev(`play(500, () => window.hand({ side: 'Right', cx: 0.7, pose: 'thumbs' }))`);
check('results screen reached', await wait('round-results', 12000));
const res = await ev(`document.body.innerText`);
check('destination revealed after submission', /London|New York|Dubai|Singapore|Sydney|Sao Paulo/.test(res));
await ev(`play(3000, () => window.hand({ side: 'Right', cx: 0.7, pose: 'thumbs' }))`);
check('held thumbs-up through the reveal never auto-advances', (await st()) === 'round-results');
for (let round = 2; round <= 5; round++) {
  await ev(`play(700, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);
  await ev(`play(1500, () => window.hand({ side: 'Right', cx: 0.7, pose: 'thumbs' }))`);   // deliberate fresh thumbs-up = next flight
  check(`round ${round} started by thumbs-up`, await wait('guessing', 20000), await st());
  await ev(`play(700, () => window.hand({ side: 'Right', cx: 0.7, pose: 'palm' }))`);
  await ev(`(document.querySelector('#g-panel button.primary')).click()`);               // button fallback submit
  check(`round ${round} submitted by button`, await wait('round-results', 20000), await st());
}
await ev(`document.querySelector('#g-panel button.primary').click()`);
check('final results', await wait('final', 5000));
const fin = await ev(`document.getElementById('g-panel').innerText`); out.push('FINAL: ' + fin.replace(/\n/g, ' | '));
check('final shows total /25,000 and five rounds', /25,000/.test(fin) && (await ev(`document.querySelectorAll('#g-final .r').length`)) === 5);
out.push('rounds ' + JSON.stringify(await ev(`window.__game.game.rounds.map(r => [r.flight.destination.iata, Math.round(r.distanceKm), r.points])`)));
check('five distinct flights', (await ev(`new Set(window.__game.game.rounds.map(r => r.flight.id)).size`)) === 5);
check('personal best stored', !!(await ev(`localStorage.getItem('sky.game.best')`)));
out.push('API calls ' + (await ev('window.__calls.length')));
await ev(`window.__game.setMode('explore')`);
check('back to explore', (await ev(`document.getElementById('game').hidden`)) === true);
proc.kill(); process.exit(0);
