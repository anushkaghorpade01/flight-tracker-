// Captures route-VALIDATED real flights worldwide into public/data/recorded-flights.json.
// Positions: adsb.lol (ODbL). Routes: Virtual Radar Server standing data (CC0) ONLY - adsbdb route data is NOT bundled
// (its README forbids copying/publishing/incorporating into other databases). Airline names: OpenFlights airlines.dat (ODbL).
// Usage: node scripts/record-flights.mjs [--target 160]   (polite: >=1.5 s between upstream calls, ~55 requests total)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createFlightApi, ATTRIBUTION, ATTRIBUTION_VRS } from '../server/flight-api.mjs';
import { loadVrsRoutes, USER_AGENT } from '../server/vrs-routes.mjs';
import { parseCsv } from '../server/csv.mjs';

const root = new URL('../', import.meta.url);
const TARGET = Number(process.argv[process.argv.indexOf('--target') + 1]) || 160;
const DELAY_MS = 4000; // adsb.lol has short burst windows below its 500/day cap: stay slow
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// [continent, name, lat, lng]
const REGIONS = [
  ['N. America east', 'New York', 40.6, -73.9], ['N. America east', 'Atlanta', 33.6, -84.4], ['N. America east', 'Chicago', 41.9, -87.9],
  ['N. America east', 'Florida', 27.5, -81.5], ['N. America east', 'Toronto', 43.7, -79.6], ['N. America east', 'Boston', 42.4, -71],
  ['N. America west', 'Los Angeles', 34, -118.4], ['N. America west', 'San Francisco', 37.6, -122.4], ['N. America west', 'Seattle', 47.5, -122.3],
  ['N. America west', 'Phoenix', 33.4, -112], ['N. America west', 'Dallas', 32.9, -97], ['N. America west', 'Denver', 39.8, -104.7],
  ['Central America', 'Mexico City', 19.4, -99.1],
  ['Europe', 'London', 51.5, -0.5], ['Europe', 'Frankfurt', 50, 8.5], ['Europe', 'Paris', 48.9, 2.4], ['Europe', 'Madrid', 40.5, -3.6],
  ['Europe', 'Rome', 41.8, 12.2], ['Europe', 'Amsterdam', 52.3, 4.8], ['Europe', 'Stockholm', 59.6, 17.9], ['Europe', 'Istanbul', 41, 29],
  ['Europe', 'Warsaw', 52.2, 21], ['Europe', 'Dublin', 53.4, -6.3],
  ['Middle East', 'Dubai', 25.2, 55.4], ['Middle East', 'Doha', 25.3, 51.6], ['Middle East', 'Riyadh', 24.9, 46.7], ['Middle East', 'Tel Aviv', 32, 34.9],
  ['India', 'Delhi', 28.6, 77.1], ['India', 'Mumbai', 19.1, 72.9], ['India', 'Chennai', 13, 80.2], ['India', 'Kolkata', 22.6, 88.4],
  ['SE Asia', 'Singapore', 1.4, 103.9], ['SE Asia', 'Bangkok', 13.7, 100.7], ['SE Asia', 'Kuala Lumpur', 2.7, 101.7], ['SE Asia', 'Jakarta', -6.1, 106.7],
  ['SE Asia', 'Manila', 14.5, 121], ['SE Asia', 'Ho Chi Minh', 10.8, 106.7],
  ['East Asia', 'Tokyo', 35.6, 139.7], ['East Asia', 'Seoul', 37.5, 126.9], ['East Asia', 'Shanghai', 31.2, 121.8], ['East Asia', 'Hong Kong', 22.3, 113.9],
  ['East Asia', 'Beijing', 40.1, 116.6], ['East Asia', 'Taipei', 25.1, 121.2], ['East Asia', 'Osaka', 34.8, 135.4],
  ['Oceania', 'Sydney', -33.9, 151.2], ['Oceania', 'Melbourne', -37.7, 144.8], ['Oceania', 'Brisbane', -27.4, 153.1], ['Oceania', 'Perth', -31.9, 115.9],
  ['Oceania', 'Auckland', -37, 174.8],
  ['S. America', 'Sao Paulo', -23.5, -46.6], ['S. America', 'Buenos Aires', -34.8, -58.5], ['S. America', 'Santiago', -33.4, -70.8],
  ['S. America', 'Bogota', 4.7, -74.1], ['S. America', 'Lima', -12, -77], ['S. America', 'Rio', -22.8, -43.2],
  ['Africa', 'Johannesburg', -26.1, 28.2], ['Africa', 'Lagos', 6.6, 3.3], ['Africa', 'Nairobi', -1.3, 36.9], ['Africa', 'Casablanca', 33.4, -7.6],
  ['Africa', 'Addis Ababa', 9, 38.8], ['Africa', 'Cairo', 30.1, 31.4],
];

const airports = JSON.parse(readFileSync(new URL('public/data/airports.json', root), 'utf8'));
console.log('loading CC0 routes + OpenFlights airlines...');
const vrsRoutes = await loadVrsRoutes({ cachePath: new URL('.cache/vrs-routes.csv.gz', root).pathname });
const airlines = new Map();
{
  const r = await fetch('https://raw.githubusercontent.com/jpatokal/openflights/master/data/airlines.dat', { headers: { 'user-agent': USER_AGENT } });
  for (const [, name, , iata, icao, , , active] of parseCsv(await r.text()).map((x) => x.slice(0, 8))) {
    if (icao && /^[A-Z]{3}$/.test(icao) && active === 'Y' && !airlines.has(icao)) airlines.set(icao, { name, iata: /^[A-Z0-9]{2}$/.test(iata) ? iata : null });
  }
}
console.log(`  ${vrsRoutes.size} routes, ${airlines.size} airlines`);

const api = createFlightApi({
  airports, routeSources: ['vrs'], vrsRoutes, airlines, useRouteset: false,
  cacheTtlMs: 0, maxCandidates: 40, maxResolve: 600, adsbBudgetPerDay: 200, concurrency: 8, gapMs: 0,
});

// Region results are cached on disk (3 h) so an interrupted/rate-limited run can resume without re-querying.
const CACHE = new URL('.cache/record-regions.json', root);
let cache = {};
try { cache = existsSync(CACHE) ? JSON.parse(readFileSync(CACHE, 'utf8')) : {}; } catch { cache = {}; }
mkdirSync(new URL('.cache/', root), { recursive: true });
const byRegion = [];
let halted = null;
for (const [continent, name, lat, lng] of REGIONS) {
  const c = cache[name];
  if (c && Date.now() - c.at < 3 * 3600_000) { byRegion.push({ continent, name, candidates: c.candidates }); console.log(`${name.padEnd(14)} (cached) valid=${c.candidates.length}`); continue; }
  let res = null;
  for (let attempt = 0; attempt < 2 && !res; attempt++) {
    try { res = await api.nearby(lat, lng, 460, { max: 40, resolveLimit: 600 }); }
    catch (e) {
      console.log(`${name}: ${e.message}`);
      if (/rate|budget|429/i.test(e.message) && attempt === 0) { console.log('  backing off 70 s...'); await sleep(70_000); continue; }
      if (/rate|budget|429/i.test(e.message)) halted = e.message;
      break;
    }
  }
  if (halted) break;
  if (res) {
    byRegion.push({ continent, name, candidates: res.candidates });
    cache[name] = { at: Date.now(), candidates: res.candidates };
    writeFileSync(CACHE, JSON.stringify(cache));
    console.log(`${name.padEnd(14)} aircraft=${res.diag.aircraft} airliners=${res.diag.filtered} valid=${res.candidates.length}`);
  }
  await sleep(DELAY_MS);
}

// ---- selection: spread over regions, one per callsign/airframe, <=3 per origin-destination, mix short & long ----
const picked = [], seenCs = new Set(), seenHex = new Set(), pairCount = new Map();
const hexOf = (f) => f.id.split(':')[2];
const tryAdd = (f) => {
  const pair = `${f.origin.icao}-${f.destination.icao}`;
  if (seenCs.has(f.callsign) || seenHex.has(hexOf(f)) || (pairCount.get(pair) || 0) >= 3) return false;
  seenCs.add(f.callsign); seenHex.add(hexOf(f)); pairCount.set(pair, (pairCount.get(pair) || 0) + 1);
  picked.push(f); return true;
};
// alternate long/short within each region's list so both kinds are represented
const queues = byRegion.map((r) => {
  const s = [...r.candidates].sort((a, b) => a.routeCheck.routeKm - b.routeCheck.routeKm);
  const mixed = [];
  while (s.length) { mixed.push(s.pop()); if (s.length) mixed.push(s.shift()); }
  return { ...r, mixed, taken: 0 };
});
for (const cap of [3, 5, 8, 12]) {
  for (let round = 0; round < cap && picked.length < TARGET; round++) {
    for (const q of queues) {
      if (picked.length >= TARGET) break;
      if (q.taken >= cap) continue;
      while (q.mixed.length) { const f = q.mixed.shift(); if (tryAdd(f)) { q.taken++; break; } }
    }
  }
}
const capturedAt = new Date().toISOString();
const flights = picked.map((f) => ({
  ...f, id: `rec:${f.id.slice(5)}`, kind: 'recorded', capturedAt, distanceKm: null,
  source: { positions: 'adsb.lol', route: 'vrs-standing-data', airlines: 'openflights' },
}));
const continentOf = new Map(); queues.forEach((q) => q.candidates.forEach((c) => continentOf.set(c.callsign, q.continent)));
const dist = {}; for (const f of picked) dist[continentOf.get(f.callsign)] = (dist[continentOf.get(f.callsign)] || 0) + 1;
const km = picked.map((f) => f.routeCheck.routeKm);
const stats = {
  count: flights.length, byRegion: dist, shortUnder1500km: km.filter((k) => k < 1500).length,
  medium1500to4000km: km.filter((k) => k >= 1500 && k < 4000).length, longOver4000km: km.filter((k) => k >= 4000).length,
  distinctRoutes: pairCount.size,
};

const out = {
  kind: 'recorded', capturedAt, generatedBy: 'scripts/record-flights.mjs',
  attribution: [
    ...ATTRIBUTION.slice(0, 1),
    ATTRIBUTION_VRS,
    'Airline names: OpenFlights (https://openflights.org/data.php), ODbL 1.0 / DbCL.',
    ATTRIBUTION[1],
    'This file is a Derived Database of adsb.lol data under the Open Database Licence (ODbL) 1.0; it is made available under ODbL 1.0 (share-alike): https://opendatacommons.org/licenses/odbl/1-0/',
    'Each flight was validated geometrically (position lies along the great circle of the listed route, heading towards the destination). Routes come from scheduled-route data and can be wrong for ad-hoc re-routings; no warranty.',
  ],
  stats, flights,
};
writeFileSync(new URL('public/data/recorded-flights.json', root), JSON.stringify(out));
console.log(JSON.stringify(stats, null, 1), halted ? `HALTED EARLY: ${halted}` : '');
console.log(`upstream requests: ${JSON.stringify(api.stats)}`);
