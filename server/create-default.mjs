// Shared bootstrap for server/index.mjs and the Vite plugin: loads airports from disk and builds the API.
// Env: FLIGHT_ROUTE_SOURCES=adsbdb|vrs|adsbdb,vrs (default adsbdb). 'vrs' downloads the CC0 routes file (~4 MB gz) once into .cache/.
import { readFileSync } from 'node:fs';
import { createFlightApi } from './flight-api.mjs';
import { loadVrsRoutes } from './vrs-routes.mjs';

export function createDefaultApi({ root = new URL('../', import.meta.url), log = console } = {}) {
  const airports = JSON.parse(readFileSync(new URL('public/data/airports.json', root), 'utf8'));
  const sources = (process.env.FLIGHT_ROUTE_SOURCES || 'adsbdb').split(',').map((s) => s.trim()).filter(Boolean);
  let api = createFlightApi({ airports, routeSources: sources.filter((s) => s !== 'vrs') });
  let current = api;
  if (sources.includes('vrs')) {
    // build with vrs once the file is loaded; until then the adsbdb-only api serves
    loadVrsRoutes({ cachePath: new URL('.cache/vrs-routes.csv.gz', root).pathname })
      .then((vrsRoutes) => { current = createFlightApi({ airports, routeSources: sources, vrsRoutes }); log.log?.('[flights] VRS standing-data routes loaded'); })
      .catch((e) => log.warn?.('[flights] VRS routes unavailable:', e.message));
  }
  return { handle: (req, res) => current.handle(req, res), get api() { return current; } };
}
