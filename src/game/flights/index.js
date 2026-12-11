// Client flight service (browser + node, no node-only imports). See README.md.
import { haversineKm } from './geo.js';

export class FlightError extends Error {
  /** code: 'no-flight' | 'network' | 'aborted' | 'ratelimited' | 'no-recorded' | 'bad-response' */
  constructor(code, message, extra = {}) {
    super(message);
    this.name = 'FlightError';
    this.code = code;
    Object.assign(this, extra);
  }
}

const DEFAULT_RADII = [60, 120, 200, 350];
const isAbort = (e, signal) => signal?.aborted || e?.name === 'AbortError';
const validFlight = (f) => f && typeof f.id === 'string' && f.position && Number.isFinite(f.position.lat) && Number.isFinite(f.position.lng) && f.origin && f.destination;

export function createFlightService({ base = '', fetchImpl = (...a) => globalThis.fetch(...a), airports = null, demoFlights = null } = {}) {
  const apiBase = base.replace(/\/$/, '');
  const dataBase = base === '' || base.endsWith('/') ? base : base + '/';
  let recordedP = null, demoP = null;

  async function getJson(url, signal) {
    let r;
    try { r = await fetchImpl(url, { signal, headers: { accept: 'application/json' } }); }
    catch (e) { if (isAbort(e, signal)) throw new FlightError('aborted', 'Request aborted', { cause: e }); throw new FlightError('network', `Network error: ${e?.message || e}`, { cause: e }); }
    let body = null;
    try { body = await r.json(); } catch { body = undefined; }
    return { status: r.status, ok: r.ok, body };
  }

  async function loadFile(name, signal) {
    const { ok, body } = await getJson(`${dataBase}data/${name}`, signal);
    if (!ok || !body || !Array.isArray(body.flights)) throw new FlightError('bad-response', `Could not load ${name}`);
    return body.flights.filter(validFlight);
  }
  /** Loads (once) public/data/recorded-flights.json. Resolves to the flights array. */
  const loadRecorded = (signal) => (recordedP ??= loadFile('recorded-flights.json', signal).catch((e) => { recordedP = null; throw e; }));
  const loadDemo = (signal) => (demoP ??= demoFlights ? Promise.resolve(demoFlights) : loadFile('demo-flights.json', signal).catch((e) => { demoP = null; throw e; }));

  const nearestOf = (list, lat, lng, exclude) => {
    let best = null, bd = Infinity;
    for (const f of list) {
      if (exclude?.has(f.id)) continue;
      const d = haversineKm(lat, lng, f.position.lat, f.position.lng);
      if (d < bd) { bd = d; best = f; }
    }
    return best ? { ...best, distanceKm: Math.round(bd * 10) / 10 } : null;
  };
  /** Nearest not-excluded recorded flight to (lat,lng), or null. distanceKm is recomputed from the player. */
  async function recordedNear(lat, lng, exclude = new Set()) { return nearestOf(await loadRecorded(), lat, lng, exclude); }

  async function findLive({ lat, lng, exclude, radiiKm, signal, onProgress }) {
    let sawNone = false;
    for (const radiusKm of radiiKm) {
      if (signal?.aborted) throw new FlightError('aborted', 'Request aborted');
      onProgress?.({ radiusKm, message: `Scanning the sky within ${radiusKm} km...` });
      const url = `${apiBase}/api/flights/nearby?lat=${lat.toFixed(4)}&lng=${lng.toFixed(4)}&radiusKm=${radiusKm}`;
      const { status, body } = await getJson(url, signal);
      if (status === 429 || body?.error === 'ratelimited') throw new FlightError('ratelimited', body?.message || 'Flight data is rate limited right now');
      if (status === 404 && body?.error === 'none') { sawNone = true; continue; }
      if (status !== 200 || !body || body.ok !== true || !Array.isArray(body.candidates)) {
        throw new FlightError(body === undefined || body === null ? 'bad-response' : 'network', body?.message || `Flight service error (HTTP ${status})`, { status });
      }
      const flight = body.candidates.filter(validFlight).find((c) => !exclude.has(c.id));
      if (flight) return { flight: { ...flight, attribution: flight.attribution || body.attribution }, radiusKm };
      sawNone = true;
    }
    throw new FlightError('no-flight', sawNone ? 'No new flights found nearby' : 'No flights found');
  }

  /**
   * Finds a flight. Live first (expanding radius), then recorded, then demo only if allowDemo.
   * Resolves { flight, radiusKm, mode, notice } or throws FlightError.
   */
  async function findFlight({ lat, lng, exclude = new Set(), radiiKm = DEFAULT_RADII, signal, onProgress, allowDemo = false, liveOnly = false } = {}) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw new FlightError('no-flight', 'Invalid location');
    let liveErr;
    try {
      const r = await findLive({ lat, lng, exclude, radiiKm, signal, onProgress });
      return { flight: r.flight, radiusKm: r.radiusKm, mode: 'live', notice: null };
    } catch (e) {
      if (!(e instanceof FlightError)) throw e;
      if (e.code === 'aborted') throw e;
      liveErr = e;
      if (liveOnly) throw e;
    }
    const why = {
      network: 'Live flight data is unavailable right now',
      'bad-response': 'Live flight data is unavailable right now',
      ratelimited: 'Live flight data is busy right now',
      'no-flight': 'No live flights with a verified route were found near you',
    }[liveErr.code] || 'Live flight data is unavailable';

    onProgress?.({ radiusKm: null, message: 'Using a recorded real flight instead...' });
    let recordedLoaded = false;
    try {
      const flights = await loadRecorded(signal);
      recordedLoaded = true;
      const f = nearestOf(flights, lat, lng, exclude);
      if (f) return { flight: f, radiusKm: Math.round(f.distanceKm), mode: 'recorded', notice: `${why}, so this is a real flight recorded earlier (it may be far from you).` };
    } catch (e) {
      if (e instanceof FlightError && e.code === 'aborted') throw e;
    }
    if (allowDemo) {
      try {
        const f = nearestOf(await loadDemo(signal), lat, lng, exclude);
        if (f) return { flight: f, radiusKm: Math.round(f.distanceKm), mode: 'demo', notice: `${why}. This is a SYNTHETIC demo flight, not a real aircraft.` };
      } catch (e) { if (e instanceof FlightError && e.code === 'aborted') throw e; }
    }
    if (recordedLoaded) throw new FlightError('no-recorded', 'No unseen recorded flights are left', { liveCode: liveErr.code });
    throw new FlightError(liveErr.code === 'bad-response' ? 'network' : liveErr.code, `${why}, and no recorded flights are available.`, { cause: liveErr });
  }

  return { findFlight, loadRecorded, recordedNear, loadDemo, airports };
}
