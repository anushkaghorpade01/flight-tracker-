// LIVE smoke test (not part of `node --test`): runs the real pipeline once for a couple of cities and prints a short report.
// Uses adsb.lol + adsbdb + routeset, a handful of requests only. Usage: node scripts/smoke-flights.mjs
import { readFileSync } from 'node:fs';
import { createFlightApi } from '../server/flight-api.mjs';

const airports = JSON.parse(readFileSync(new URL('../public/data/airports.json', import.meta.url), 'utf8'));
const api = createFlightApi({ airports, routeSources: ['adsbdb'] });
const CITIES = [['London', 51.5, -0.12], ['Singapore', 1.35, 103.82]];
for (const [name, lat, lng] of CITIES) {
  console.log(`\n== ${name} (${lat}, ${lng}) radius 120 km`);
  try {
    const r = await api.nearby(lat, lng, 120);
    console.log(`aircraft in range: ${r.diag.aircraft}; airliner-like after filter: ${r.diag.filtered}; route not found: ${r.diag.routeNotFound}; accepted: ${r.candidates.length}`);
    console.log('rejected by reason:', JSON.stringify(r.diag.rejected));
    for (const c of r.candidates.slice(0, 5)) {
      const k = c.routeCheck;
      console.log(`  ${c.callsign.padEnd(8)} ${c.origin.iata}->${c.destination.iata} ${c.aircraft.icaoType || '?'} ${String(c.altitudeFt).padStart(5)}ft ${c.distanceKm}km away | xt=${k.crossTrackKm}km hdgDelta=${k.headingDeltaDeg}deg frac=${k.fractionAlong} route=${k.routeKm}km corroborated=[${k.corroboratedBy}]`);
    }
  } catch (e) { console.log('FAILED:', e.kind || '', e.message); }
  await new Promise((r) => setTimeout(r, 2000));
}
console.log('\nupstream request counts:', JSON.stringify(api.stats));
