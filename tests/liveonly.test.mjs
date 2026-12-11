import test from 'node:test';
import assert from 'node:assert/strict';
import { createFlightService } from '../src/game/flights/index.js';
import { validateRoute } from '../server/flight-api.mjs';

const A = (iata, lat, lng) => ({ iata, icao: 'K' + iata, name: iata, city: iata, country: 'X', countryCode: 'XX', lat, lng });
const O = A('AAA', 51, 0), D = A('BBB', 51, 40);   // ~2800 km, due east

test('live-only: a live failure never falls back to recorded or demo flights', async () => {
  let recordedFetched = false;
  const fetchImpl = async (u) => { if (String(u).includes('/api/flights/nearby')) return new Response(JSON.stringify({ ok: false, error: 'none' }), { status: 404 }); recordedFetched = true; return new Response('{}', { status: 200 }); };
  const svc = createFlightService({ fetchImpl, airports: null });
  await assert.rejects(svc.findFlight({ lat: 1, lng: 1, liveOnly: true, allowDemo: true }), (e) => e.code === 'no-flight');
  assert.equal(recordedFetched, false);
});

test('validation: flights about to land, off-route, or heading away are rejected; mid-route accepted', () => {
  const ok = validateRoute(O, D, { lat: 51, lng: 20, trackDeg: 90, altitudeFt: 36000, alnum: false });
  assert.equal(ok.ok, true);
  assert.equal(validateRoute(O, D, { lat: 51, lng: 38.5, trackDeg: 90, altitudeFt: 12000 }).reason, 'near-destination');
  assert.equal(validateRoute(O, D, { lat: 55, lng: 20, trackDeg: 90, altitudeFt: 36000 }).ok, false);
  assert.equal(validateRoute(O, D, { lat: 51, lng: 20, trackDeg: 270, altitudeFt: 36000 }).ok, false);
  assert.equal(validateRoute(O, D, { lat: 51, lng: 20, trackDeg: 90, altitudeFt: 5000 }).ok, false);
  assert.equal(validateRoute(O, D, { lat: 51.4, lng: 20, trackDeg: 110, altitudeFt: 36000, alnum: true }).reason, 'weak-callsign-route');
});
