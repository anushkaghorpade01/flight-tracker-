import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createAirportIndex, loadAirports, byIata, byIcao, nearest } from '../src/game/flights/airports.js';
import { intermediatePoint, bearingDeg } from '../src/game/flights/geo.js';
import { createFlightApi, validateRoute, classifyAircraft, isAirlineCallsign, isCargoCallsign } from '../server/flight-api.mjs';
import { createFlightService, FlightError } from '../src/game/flights/index.js';

const airportsJson = JSON.parse(readFileSync(new URL('../public/data/airports.json', import.meta.url), 'utf8'));
const idx = createAirportIndex(airportsJson);
const LHR = idx.byIata('LHR'), JFK = idx.byIata('JFK'), SIN = idx.byIata('SIN'), SYD = idx.byIata('SYD');

// ---------- helpers ----------
const mid = intermediatePoint(LHR.lat, LHR.lng, JFK.lat, JFK.lng, 0.3);
const midTrack = bearingDeg(mid.lat, mid.lng, JFK.lat, JFK.lng);
const mkAc = (o = {}) => ({ hex: 'abc123', flight: 'BAW117  ', r: 'G-TEST', t: 'B772', alt_baro: 36000, gs: 480, track: midTrack, category: 'A5', lat: mid.lat, lon: mid.lng, ...o });
const res = (status, body, headers = {}) => ({ ok: status >= 200 && status < 300, status, headers: { get: (k) => headers[k.toLowerCase()] ?? null }, text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const dbRoute = (o, d, cs = 'BAW117') => ({ response: { flightroute: { callsign: cs, callsign_iata: 'BA117', airline: { name: 'British Airways', iata: 'BA', icao: 'BAW' },
  origin: { icao_code: o.icao, iata_code: o.iata }, destination: { icao_code: d.icao, iata_code: d.iata } } } });

function fakeFetch({ ac = [mkAc()], routes = {}, point, routeset, counts = {} } = {}) {
  const f = async (url, opts = {}) => {
    const u = String(url);
    const bump = (k) => { counts[k] = (counts[k] || 0) + 1; };
    if (u.includes('/v2/point/')) { bump('point'); return point ? point() : res(200, { ac }); }
    if (u.includes('/api/0/routeset')) { bump('routeset'); return routeset ? routeset(opts) : res(201, ''); }
    if (u.includes('api.adsbdb.com/v0/callsign/')) {
      bump('adsbdb'); const cs = decodeURIComponent(u.split('/').pop());
      const r = routes[cs]; return typeof r === 'function' ? r() : r ? res(200, r) : res(404, { response: 'unknown callsign' });
    }
    throw new Error('unexpected url ' + u);
  };
  f.counts = counts; return f;
}
const mkApi = (fetchImpl, o = {}) => createFlightApi({ airports: idx, fetchImpl, gapMs: 0, ...o });
async function call(api, url, ip = '9.9.9.9') {
  const r = { status: 0, body: '', writeHead(s) { this.status = s; }, end(t) { this.body = t || ''; } };
  await api.handle({ url, method: 'GET', socket: { remoteAddress: ip } }, r);
  return { status: r.status, json: r.body ? JSON.parse(r.body) : null };
}
const Q = `/api/flights/nearby?lat=${mid.lat}&lng=${mid.lng}&radiusKm=100`;

// ---------- airports ----------
test('airports: lookups and nearest', () => {
  assert.equal(idx.byIata('lhr').icao, 'EGLL');
  assert.equal(idx.byIcao('KJFK').city, 'New York');
  assert.equal(idx.byIata('ZZZ'), null);
  assert.equal(idx.byIata(null), null);
  const n = idx.nearest(48.85, 2.35, 3);
  assert.equal(n.length, 3);
  assert.ok(['ORY', 'CDG', 'LBG'].includes(n[0].airport.iata));
  assert.ok(n[0].distanceKm <= n[1].distanceKm);
  assert.ok(airportsJson.rows.length > 3000 && JSON.stringify(airportsJson).length < 700_000);
  loadAirports(airportsJson);
  assert.equal(byIata('SIN').countryCode, 'SG');
  assert.equal(byIcao('WSSS').iata, 'SIN');
  assert.equal(nearest(1.36, 103.99, 1)[0].airport.iata, 'SIN');
  assert.throws(() => createAirportIndex({}), /invalid/);
});

// ---------- validation ----------
const stateOk = { lat: mid.lat, lng: mid.lng, trackDeg: midTrack, altitudeFt: 36000 };
test('validateRoute: accepts a consistent flight and records metrics', () => {
  const v = validateRoute(LHR, JFK, stateOk);
  assert.equal(v.ok, true);
  assert.ok(v.metrics.crossTrackKm < 5);
  assert.ok(Math.abs(v.metrics.fractionAlong - 0.3) < 0.02);
  assert.ok(v.metrics.headingDeltaDeg < 5);
  assert.ok(v.metrics.routeKm > 5000);
});
test('validateRoute: rejects when the aircraft is not along the route (callsign mapped to wrong route)', () => {
  const p = intermediatePoint(SIN.lat, SIN.lng, SYD.lat, SYD.lng, 0.5);
  const v = validateRoute(LHR, JFK, { lat: p.lat, lng: p.lng, trackDeg: 130, altitudeFt: 36000 });
  assert.equal(v.ok, false);
  assert.match(v.reason, /off-route|not-along-route/);
});
test('validateRoute: rejects aircraft beyond the destination', () => {
  const beyond = intermediatePoint(LHR.lat, LHR.lng, JFK.lat, JFK.lng, 1.2);
  assert.equal(validateRoute(LHR, JFK, { ...beyond, trackDeg: 250, altitudeFt: 30000 }).ok, false);
});
test('validateRoute: rejects a flight heading away from the destination', () => {
  const v = validateRoute(LHR, JFK, { ...stateOk, trackDeg: (midTrack + 180) % 360 });
  assert.equal(v.ok, false);
  assert.equal(v.reason, 'heading-away');
});
test('validateRoute: rejects aircraft on the ground, missing heading, unknown airports', () => {
  assert.equal(validateRoute(LHR, JFK, { ...stateOk, onGround: true }).reason, 'on-ground');
  assert.equal(validateRoute(LHR, JFK, { ...stateOk, altitudeFt: 500 }).reason, 'on-ground');
  assert.equal(validateRoute(LHR, JFK, { ...stateOk, trackDeg: null }).reason, 'no-heading');
  assert.equal(validateRoute(null, JFK, stateOk).reason, 'unknown-airport');
  assert.equal(validateRoute(LHR, undefined, stateOk).reason, 'unknown-airport');
  assert.equal(validateRoute(LHR, LHR, stateOk).reason, 'same-airport');
});
test('validateRoute: rejects aircraft already at the destination', () => {
  const v = validateRoute(LHR, JFK, { lat: JFK.lat + 0.02, lng: JFK.lng, trackDeg: 250, altitudeFt: 6000 });
  assert.equal(v.ok, false);
});

// ---------- callsign / aircraft filtering ----------
test('callsign filtering: airline codes pass; registrations, GA, cargo, military do not', () => {
  for (const cs of ['BAW117', 'EIN76H', 'RYR2FH', 'UAL1', 'TOM6BK']) assert.ok(isAirlineCallsign(cs), cs);
  for (const cs of ['G-ABCD', 'N123AB', 'GABCD', 'DEABC', '', 'BAW', 'BAW12345']) assert.ok(!isAirlineCallsign(cs), cs);
  assert.ok(isCargoCallsign('FDX123') && isCargoCallsign('UPS9') && !isCargoCallsign('BAW117'));
  assert.equal(classifyAircraft(mkAc()).ok, true);
  assert.equal(classifyAircraft(mkAc({ flight: 'FDX123' })).reason, 'cargo');
  assert.equal(classifyAircraft(mkAc({ flight: 'G-ABCD' })).reason, 'callsign-shape');
  assert.equal(classifyAircraft(mkAc({ flight: 'RCH123' })).reason, 'non-airline');
  assert.equal(classifyAircraft(mkAc({ dbFlags: 1 })).reason, 'military');
  assert.equal(classifyAircraft(mkAc({ alt_baro: 'ground' })).reason, 'ground-or-unknown-alt');
  assert.equal(classifyAircraft(mkAc({ alt_baro: 2000 })).reason, 'low-altitude');
  assert.equal(classifyAircraft(mkAc({ category: 'A1', t: 'PC12' })).reason, 'not-airliner-type');
  assert.equal(classifyAircraft(mkAc({ category: 'A7', t: 'EC35' })).reason, 'not-airliner-type');
  assert.equal(classifyAircraft(mkAc({ category: undefined, t: 'A320' })).ok, true);
});

// ---------- handler / pipeline ----------
test('nearby: returns a validated, enriched flight with the exact schema', async () => {
  const f = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) } });
  const { status, json } = await call(mkApi(f), Q);
  assert.equal(status, 200);
  assert.equal(json.ok, true); assert.equal(json.kind, 'live');
  const c = json.candidates[0];
  assert.equal(c.callsign, 'BAW117'); assert.equal(c.flightNumber, 'BA117');
  assert.deepEqual(c.airline, { name: 'British Airways', iata: 'BA', icao: 'BAW' });
  assert.deepEqual(c.aircraft, { icaoType: 'B772', description: 'Boeing 777-200', registration: 'G-TEST' });
  assert.equal(c.origin.iata, 'LHR'); assert.equal(c.destination.iata, 'JFK');
  assert.equal(c.altitudeFt, 36000); assert.equal(c.groundSpeedKt, 480);
  assert.ok(c.distanceKm < 1);
  assert.ok(c.routeCheck.routeKm > 5000 && Array.isArray(c.routeCheck.corroboratedBy));
  assert.ok(json.attribution.some((a) => /ODbL/.test(a)));
  for (const k of ['id', 'kind', 'capturedAt', 'source', 'attribution', 'position', 'headingDeg', 'distanceKm', 'routeCheck']) assert.ok(k in c, k);
});
test('nearby: rejects flights whose callsign route does not contain the aircraft, or heads away', async () => {
  let r = await call(mkApi(fakeFetch({ routes: { BAW117: dbRoute(SIN, SYD) } })), Q);
  assert.equal(r.status, 404); assert.equal(r.json.error, 'none');
  r = await call(mkApi(fakeFetch({ ac: [mkAc({ track: (midTrack + 180) % 360 })], routes: { BAW117: dbRoute(LHR, JFK) } })), Q);
  assert.equal(r.json.error, 'none'); assert.equal(r.json.diag.rejected['heading-away'], 1);
  r = await call(mkApi(fakeFetch({ ac: [mkAc({ alt_baro: 'ground' })], routes: { BAW117: dbRoute(LHR, JFK) } })), Q);
  assert.equal(r.json.error, 'none');
  r = await call(mkApi(fakeFetch({ routes: { BAW117: dbRoute({ icao: 'ZZZZ', iata: 'ZZZ' }, JFK) } })), Q);
  assert.equal(r.json.error, 'none');
});
test('nearby: rejects when adsb.lol routeset disagrees; corroborates when it agrees', async () => {
  const bad = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) }, routeset: () => res(200, [{ callsign: 'BAW117', airport_codes: 'EGLL-KBOS' }]) });
  assert.equal((await call(mkApi(bad), Q)).json.diag.rejected['providers-disagree'], 1);
  const good = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) }, routeset: () => res(200, [{ callsign: 'BAW117', airport_codes: 'EGLL-KJFK', plausible: 1 }]) });
  const g = await call(mkApi(good), Q);
  assert.deepEqual(g.json.candidates[0].routeCheck.corroboratedBy, ['adsb.lol-routeset']);
  const implaus = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) }, routeset: () => res(200, [{ callsign: 'BAW117', plausible: 0 }]) });
  assert.equal((await call(mkApi(implaus), Q)).json.error, 'none');
});
test('nearby: empty routeset body is ignored (no corroboration, still accepted)', async () => {
  const f = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) }, routeset: () => res(201, '') });
  const r = await call(mkApi(f), Q);
  assert.equal(r.status, 200); assert.deepEqual(r.json.candidates[0].routeCheck.corroboratedBy, []);
});
test('nearby: filters cargo/GA before any route lookup (no wasted adsbdb calls)', async () => {
  const f = fakeFetch({ ac: [mkAc({ flight: 'FDX123' }), mkAc({ flight: 'N123AB', hex: 'a1' }), mkAc({ flight: 'UPS9', hex: 'a2' })] });
  const r = await call(mkApi(f), Q);
  assert.equal(r.json.error, 'none'); assert.equal(f.counts.adsbdb || 0, 0);
});
test('cache: second identical request is served from cache; route + negative results are cached', async () => {
  let t = 1_000_000; const now = () => t;
  const f = fakeFetch({ ac: [mkAc(), mkAc({ flight: 'XYZ999', hex: 'b2', lat: mid.lat + 0.01 })], routes: { BAW117: dbRoute(LHR, JFK) } });
  const api = mkApi(f, { now });
  await call(api, Q); await call(api, Q);
  assert.equal(f.counts.point, 1);
  assert.equal(f.counts.adsbdb, 2); // BAW117 (positive) + XYZ999 (404 -> negative)
  t += 60_000; // nearby cache expired, route caches (hours / 30 min) still valid
  await call(api, Q);
  assert.equal(f.counts.point, 2); assert.equal(f.counts.adsbdb, 2);
  t += 31 * 60_000; // negative TTL expired, positive still valid
  await call(api, Q);
  assert.equal(f.counts.adsbdb, 3);
});
test('coalescing: concurrent identical requests share one upstream fetch', async () => {
  const f = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) } });
  const api = mkApi(f);
  const rs = await Promise.all([call(api, Q), call(api, Q), call(api, Q)]);
  assert.ok(rs.every((r) => r.status === 200));
  assert.equal(f.counts.point, 1); assert.equal(f.counts.adsbdb, 1);
});
test('rate limiting: per-IP limit returns 429 ratelimited', async () => {
  const api = mkApi(fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) } }), { ipLimitPerMin: 3 });
  for (let i = 0; i < 3; i++) assert.equal((await call(api, Q, '1.1.1.1')).status, 200);
  const r = await call(api, Q, '1.1.1.1');
  assert.equal(r.status, 429); assert.equal(r.json.error, 'ratelimited');
  assert.equal((await call(api, Q, '2.2.2.2')).status, 200);
});
test('rate limiting: adsbdb route budget per minute is respected', async () => {
  const many = Array.from({ length: 10 }, (_, i) => mkAc({ flight: `AAA${100 + i}`, hex: `h${i}`, lat: mid.lat + i * 0.001 }));
  const f = fakeFetch({ ac: many });
  await call(mkApi(f, { routeBudgetPerMin: 4 }), Q);
  assert.ok(f.counts.adsbdb <= 4);
});
test('errors: upstream failures never throw out of the handler', async () => {
  const cases = [
    [() => { throw new Error('ECONNRESET'); }, 502, 'upstream'],
    [() => res(500, 'boom'), 502, 'upstream'],
    [() => res(429, '', { 'retry-after': '30' }), 429, 'ratelimited'],
    [() => res(200, '{not json'), 502, 'upstream'],
    [() => res(200, { nope: true }), 502, 'upstream'],
  ];
  for (const [point, status, error] of cases) {
    const r = await call(mkApi(fakeFetch({ point })), Q);
    assert.equal(r.status, status); assert.equal(r.json.ok, false); assert.equal(r.json.error, error);
  }
  for (const route of [() => res(200, '<html>'), () => res(500, 'x'), () => { throw new Error('down'); }, () => res(429, '', { 'retry-after': '5' })]) {
    const r = await call(mkApi(fakeFetch({ routes: { BAW117: route } })), Q);
    assert.equal(r.status, 404); assert.equal(r.json.error, 'none');
  }
  const f = fakeFetch({ routes: { BAW117: dbRoute(LHR, JFK) }, routeset: () => { throw new Error('x'); } });
  assert.equal((await call(mkApi(f), Q)).status, 200);
});
test('handler: bad params, unknown path, health', async () => {
  const api = mkApi(fakeFetch());
  assert.equal((await call(api, '/api/flights/nearby?lat=x&lng=1')).status, 400);
  assert.equal((await call(api, '/api/flights/nearby?lat=95&lng=1')).status, 400);
  assert.equal((await call(api, '/api/flights/nope')).status, 404);
  const h = await call(api, '/api/flights/health');
  assert.equal(h.status, 200); assert.equal(h.json.ok, true);
});

// ---------- client service ----------
const mkFlight = (id, lat, lng) => ({ id, kind: 'live', callsign: id, position: { lat, lng }, origin: LHR, destination: JFK, attribution: ['x'] });
const svcFetch = ({ nearby, recorded, demo, log = [] } = {}) => async (url) => {
  const u = String(url); log.push(u);
  const mk = (status, body) => ({ ok: status < 300, status, json: async () => { if (body === '__bad__') throw new Error('bad json'); return body; } });
  if (u.includes('/api/flights/nearby')) {
    const r = Number(new URL(u, 'http://x').searchParams.get('radiusKm'));
    return typeof nearby === 'function' ? nearby(r, mk) : mk(404, { ok: false, error: 'none' });
  }
  if (u.split('?')[0].endsWith('data/recorded-flights.json')) return recorded ? mk(200, { kind: 'recorded', flights: recorded }) : mk(404, {});
  if (u.split('?')[0].endsWith('data/demo-flights.json')) return demo ? mk(200, { kind: 'demo', flights: demo }) : mk(404, {});
  throw new Error('unexpected ' + u);
};
const okBody = (...c) => ({ ok: true, kind: 'live', candidates: c, attribution: [] });

test('service: expands radius gradually and reports progress', async () => {
  const log = []; const progress = [];
  const svc = createFlightService({ fetchImpl: svcFetch({ log, nearby: (r, mk) => (r < 200 ? mk(404, { ok: false, error: 'none' }) : mk(200, okBody(mkFlight('A', 1, 1)))) }) });
  const r = await svc.findFlight({ lat: 0, lng: 0, onProgress: (p) => progress.push(p.radiusKm) });
  assert.equal(r.mode, 'live'); assert.equal(r.flight.id, 'A'); assert.equal(r.radiusKm, 200); assert.equal(r.notice, null);
  assert.deepEqual(progress, [60, 120, 200]);
  assert.equal(log.filter((u) => u.includes('/nearby')).length, 3);
});
test('service: honours the exclude set (within candidates and across radii)', async () => {
  const svc = createFlightService({ fetchImpl: svcFetch({ nearby: (r, mk) => mk(200, okBody(mkFlight('A', 1, 1), mkFlight(r < 120 ? 'B' : 'C', 2, 2))) }) });
  assert.equal((await svc.findFlight({ lat: 0, lng: 0, exclude: new Set(['A']) })).flight.id, 'B');
  assert.equal((await svc.findFlight({ lat: 0, lng: 0, exclude: new Set(['A', 'B']) })).flight.id, 'C');
});
test('service: falls back live -> recorded with a notice, picking the nearest unseen', async () => {
  const rec = [mkFlight('far', 50, 50), mkFlight('near', 1, 1), mkFlight('seen', 0.1, 0.1)];
  for (const nearby of [undefined, (r, mk) => mk(500, { ok: false, error: 'upstream', message: 'x' }), () => { throw new Error('offline'); }, (r, mk) => mk(429, { ok: false, error: 'ratelimited' }), (r, mk) => mk(200, '__bad__')]) {
    const svc = createFlightService({ fetchImpl: svcFetch({ nearby, recorded: rec }) });
    const r = await svc.findFlight({ lat: 0, lng: 0, exclude: new Set(['seen']) });
    assert.equal(r.mode, 'recorded'); assert.equal(r.flight.id, 'near'); assert.ok(r.notice.length > 10);
    assert.ok(r.flight.distanceKm > 100);
  }
});
test('service: no live, no recorded -> typed errors; demo only when allowed', async () => {
  const offline = () => { throw new Error('offline'); };
  let svc = createFlightService({ fetchImpl: svcFetch({ nearby: offline }) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0 }), (e) => e instanceof FlightError && e.code === 'network');
  svc = createFlightService({ fetchImpl: svcFetch({ nearby: (r, mk) => mk(429, { ok: false, error: 'ratelimited' }) }) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0 }), (e) => e.code === 'ratelimited');
  svc = createFlightService({ fetchImpl: svcFetch({}) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0 }), (e) => e.code === 'no-flight');
  svc = createFlightService({ fetchImpl: svcFetch({ recorded: [mkFlight('r1', 1, 1)] }) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0, exclude: new Set(['r1']) }), (e) => e.code === 'no-recorded');
  const demo = [{ ...mkFlight('demo:DEMO101', 1, 1), kind: 'demo', callsign: 'DEMO101' }];
  svc = createFlightService({ fetchImpl: svcFetch({ demo }) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0 }), (e) => e.code === 'no-flight');
  const d = await svc.findFlight({ lat: 0, lng: 0, allowDemo: true });
  assert.equal(d.mode, 'demo'); assert.match(d.notice, /SYNTHETIC/); assert.equal(d.flight.kind, 'demo');
});
test('service: abort signal yields FlightError aborted; recordedNear works with base path', async () => {
  const ac = new AbortController(); ac.abort();
  const svc = createFlightService({ fetchImpl: svcFetch({ nearby: (r, mk) => mk(200, okBody(mkFlight('A', 1, 1))) }) });
  await assert.rejects(svc.findFlight({ lat: 0, lng: 0, signal: ac.signal }), (e) => e.code === 'aborted');
  const log = [];
  const s2 = createFlightService({ base: '/game/', fetchImpl: svcFetch({ log, recorded: [mkFlight('r', 5, 5)] }) });
  assert.equal((await s2.recordedNear(0, 0, new Set())).id, 'r');
  assert.ok(log[0].startsWith('/game/data/recorded-flights.json'));
  assert.equal(await s2.recordedNear(0, 0, new Set(['r'])), null);
});
