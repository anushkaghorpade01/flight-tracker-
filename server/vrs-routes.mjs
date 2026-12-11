// Loader for the Virtual Radar Server "standing data" routes (CC0-1.0): https://vrs-standing-data.adsb.lol/routes.csv.gz
// Used as an OPTIONAL route source / corroboration. Redistributable (CC0), unlike adsbdb's route data.
import { gunzipSync } from 'node:zlib';
import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { dirname } from 'node:path';

export const VRS_ROUTES_URL = 'https://vrs-standing-data.adsb.lol/routes.csv.gz';
export const USER_AGENT = 'sky-game-prototype/1.0 (educational project)';

/** Parse routes.csv text -> Map(callsign -> { airline, number, codes: string[] ICAO airport codes }) */
export function parseVrsRoutes(text) {
  const map = new Map();
  const lines = text.split('\n');
  for (let i = 1; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l) continue;
    const [callsign, code, number, airline, codes] = l.split(',');
    if (!callsign || !codes) continue;
    map.set(callsign, { airline: airline || code, number, codes: codes.split('-') });
  }
  return map;
}

/** Downloads (at most once per maxAgeMs, cached on disk) and parses the routes file. */
export async function loadVrsRoutes({ cachePath, maxAgeMs = 7 * 864e5, fetchImpl = fetch } = {}) {
  let buf = null;
  if (cachePath) {
    try { const st = await stat(cachePath); if (Date.now() - st.mtimeMs < maxAgeMs) buf = await readFile(cachePath); } catch { /* none */ }
  }
  if (!buf) {
    const r = await fetchImpl(VRS_ROUTES_URL, { headers: { 'user-agent': USER_AGENT } });
    if (!r.ok) throw new Error(`vrs routes: HTTP ${r.status}`);
    buf = Buffer.from(await r.arrayBuffer());
    if (cachePath) { await mkdir(dirname(cachePath), { recursive: true }); await writeFile(cachePath, buf); }
  }
  return parseVrsRoutes(gunzipSync(buf).toString('utf8'));
}
