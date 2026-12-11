// Airport dataset loader. Pure: works in the browser and in node (takes parsed JSON, no fetch).
// Data: OurAirports (public domain). Format produced by scripts/build-airports.mjs.
import { haversineKm } from './geo.js';

/** Build an independent index from the parsed airports.json. */
export function createAirportIndex(source) {
  if (!source || !Array.isArray(source.rows) || !Array.isArray(source.fields)) throw new Error('airports: invalid source');
  const f = source.fields, ix = (n) => f.indexOf(n);
  const I = { iata: ix('iata'), icao: ix('icao'), name: ix('name'), city: ix('city'), cc: ix('countryCode'), lat: ix('lat'), lng: ix('lng') };
  const countries = source.countries || {};
  const list = source.rows.map((r) => ({
    iata: r[I.iata], icao: r[I.icao] || null, name: r[I.name], city: r[I.city] || null,
    country: countries[r[I.cc]] || r[I.cc] || null, countryCode: r[I.cc] || null, lat: r[I.lat], lng: r[I.lng],
  }));
  const iataMap = new Map(), icaoMap = new Map();
  for (const a of list) { iataMap.set(a.iata, a); if (a.icao) icaoMap.set(a.icao, a); }
  const norm = (c) => (typeof c === 'string' ? c.trim().toUpperCase() : '');
  return {
    size: list.length,
    all: () => list,
    byIata: (c) => iataMap.get(norm(c)) || null,
    byIcao: (c) => icaoMap.get(norm(c)) || null,
    nearest(lat, lng, n = 1) {
      return list
        .map((a) => ({ airport: a, distanceKm: haversineKm(lat, lng, a.lat, a.lng) }))
        .sort((x, y) => x.distanceKm - y.distanceKm)
        .slice(0, n);
    },
  };
}

let current = null;
/** Load the module-level dataset from parsed JSON. Returns the index. */
export function loadAirports(source) { current = createAirportIndex(source); return current; }
const need = () => { if (!current) throw new Error('airports not loaded: call loadAirports(json) first'); return current; };
export const byIata = (code) => need().byIata(code);
export const byIcao = (code) => need().byIcao(code);
/** n nearest airports as [{airport, distanceKm}]. */
export const nearest = (lat, lng, n = 1) => need().nearest(lat, lng, n);
