// Builds public/data/airports.json from OurAirports (public domain).
// Usage: node scripts/build-airports.mjs
import { writeFile, mkdir } from 'node:fs/promises';
import { parseCsvObjects } from '../server/csv.mjs';

const UA = 'sky-game-prototype/1.0 (educational project)';
const BASE = 'https://davidmegginson.github.io/ourairports-data/';
const OUT = new URL('../public/data/airports.json', import.meta.url);

async function get(name) {
  const r = await fetch(BASE + name, { headers: { 'user-agent': UA } });
  if (!r.ok) throw new Error(`${name}: HTTP ${r.status}`);
  return r.text();
}

const airportsCsv = await get('airports.csv');
await new Promise((r) => setTimeout(r, 1000));
const countriesCsv = await get('countries.csv');

const countryNames = {};
for (const c of parseCsvObjects(countriesCsv)) countryNames[c.code] = c.name;

const rows = [];
const usedCountries = {};
for (const a of parseCsvObjects(airportsCsv)) {
  if (a.scheduled_service !== 'yes') continue;
  if (!['large_airport', 'medium_airport', 'small_airport'].includes(a.type)) continue;
  const iata = (a.iata_code || '').trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(iata)) continue;
  const icao = ((a.icao_code || a.gps_code || a.ident) || '').trim().toUpperCase();
  const lat = Number(a.latitude_deg), lng = Number(a.longitude_deg);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
  const cc = a.iso_country;
  usedCountries[cc] = countryNames[cc] || cc;
  rows.push([iata, icao, a.name, a.municipality || '', cc, +lat.toFixed(4), +lng.toFixed(4)]);
}
rows.sort((x, y) => x[0].localeCompare(y[0]));

const out = {
  kind: 'airports',
  version: 1,
  generatedAt: new Date().toISOString(),
  source: 'OurAirports (https://ourairports.com/data/), public domain',
  attribution: ['Airport data: OurAirports (https://ourairports.com/), released to the Public Domain.'],
  fields: ['iata', 'icao', 'name', 'city', 'countryCode', 'lat', 'lng'],
  countries: usedCountries,
  rows,
};
await mkdir(new URL('../public/data/', import.meta.url), { recursive: true });
const json = JSON.stringify(out);
await writeFile(OUT, json);
console.log(`airports: ${rows.length} rows, ${(json.length / 1024).toFixed(0)} KB`);
