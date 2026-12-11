// Writes public/data/demo-flights.json: clearly SYNTHETIC flights for offline UI testing only.
import { readFileSync, writeFileSync } from 'node:fs';
import { createAirportIndex } from '../src/game/flights/airports.js';
import { intermediatePoint, bearingDeg } from '../src/game/flights/geo.js';
import { validateRoute } from '../server/flight-api.mjs';

const idx = createAirportIndex(JSON.parse(readFileSync(new URL('../public/data/airports.json', import.meta.url), 'utf8')));
const DEFS = [['LHR', 'JFK', 0.42], ['SIN', 'SYD', 0.5], ['DXB', 'DEL', 0.35], ['GRU', 'SCL', 0.55], ['LAX', 'HND', 0.3], ['JNB', 'NBO', 0.6]];
const capturedAt = new Date().toISOString();
const flights = DEFS.map(([o, d, f], i) => {
  const origin = idx.byIata(o), destination = idx.byIata(d);
  const p = intermediatePoint(origin.lat, origin.lng, destination.lat, destination.lng, f);
  const headingDeg = Math.round(bearingDeg(p.lat, p.lng, destination.lat, destination.lng));
  const v = validateRoute(origin, destination, { ...p, trackDeg: headingDeg, altitudeFt: 36000 });
  if (!v.ok) throw new Error(`demo ${o}-${d} invalid: ${v.reason}`);
  return {
    id: `demo:DEMO${101 + i}`, kind: 'demo', capturedAt, source: { positions: 'synthetic', route: 'synthetic' },
    attribution: ['SYNTHETIC DEMO FLIGHT - fictional callsign and position, not a real aircraft. For offline UI testing only.'],
    callsign: `DEMO${101 + i}`, flightNumber: `DX${101 + i}`, airline: { name: 'Demo Air (fictional)', iata: 'DX', icao: 'DMO' },
    aircraft: { icaoType: null, description: null, registration: null },
    position: { lat: +p.lat.toFixed(4), lng: +p.lng.toFixed(4) }, altitudeFt: 36000, groundSpeedKt: 450, headingDeg,
    distanceKm: null, origin, destination, routeCheck: { ...v.metrics, method: 'synthetic-great-circle' },
  };
});
writeFileSync(new URL('../public/data/demo-flights.json', import.meta.url), JSON.stringify({ kind: 'demo', capturedAt, generatedBy: 'scripts/build-demo-flights.mjs', attribution: ['SYNTHETIC DATA - not real flights.'], flights }, null, 1));
console.log(flights.map((f) => `${f.callsign} ${f.origin.iata}->${f.destination.iata} @${f.position.lat},${f.position.lng} hdg ${f.headingDeg}`).join('\n'));
