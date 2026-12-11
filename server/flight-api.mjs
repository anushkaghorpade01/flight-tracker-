// Server-side flight pipeline + plain-node `http` compatible handler. No dependencies.
//
// Pipeline: adsb.lol positions -> airliner filter -> route lookup (adsbdb and/or CC0 VRS standing data)
//           -> geometric VALIDATION against the aircraft's real state -> enrichment.
import { createAirportIndex } from '../src/game/flights/airports.js';
import { haversineKm, bearingDeg, angleDiffDeg, routeGeometry } from '../src/game/flights/geo.js';
import { AIRLINER_TYPES, describeType } from './aircraft-types.mjs';

export const USER_AGENT = 'sky-game-prototype/1.0 (educational project)';
export const ADSB_LOL = 'https://api.adsb.lol';
export const ADSBDB = 'https://api.adsbdb.com';
export const KM_PER_NM = 1.852;
export const MAX_RADIUS_NM = 250;

export const ATTRIBUTION = [
  'Aircraft positions: adsb.lol community ADS-B network (https://adsb.lol), data licensed under ODbL 1.0 (https://opendatacommons.org/licenses/odbl/1-0/).',
  'Airport data: OurAirports (https://ourairports.com/data/), public domain.',
];
export const ATTRIBUTION_ADSBDB = 'Flight routes: adsbdb (https://www.adsbdb.com), looked up live and not redistributed. Route data by David J Taylor (Edinburgh) and Jim Mason (Glasgow).';
export const ATTRIBUTION_VRS = 'Flight routes: Virtual Radar Server standing data (https://github.com/vradarserver/standing-data), CC0 1.0.';

// ---- callsign / aircraft filtering ---------------------------------------------------------
/** 3-letter ICAO airline designator + 1-4 digits + up to 2 letters (e.g. BAW117, EIN76H, RYR2FH, TOM6BK). */
export const AIRLINE_CALLSIGN_RE = /^[A-Z]{3}\d{1,4}[A-Z]{0,2}$/;
/** Cargo / package / freight operators (ICAO designators) - not passenger flights. Documented in docs/FLIGHT_DATA.md. */
export const CARGO_PREFIXES = new Set([
  'FDX', 'UPS', 'GTI', 'CLX', 'ABX', 'ATN', 'BOX', 'DHK', 'DHL', 'PAC', 'CKS', 'QAC', 'TAY', 'MPH', 'CAO', 'CKK', 'CSS', 'SQC',
  'BCS', 'EAT', 'SWN', 'NCA', 'LCO', 'AJT', 'ICL', 'GEC', 'ABW', 'CJT', 'KFS', 'SRR', 'MTN', 'NPT', 'SOO', 'RCF', 'ADB', 'FHY',
]);
/** Military / government / business-jet-charter prefixes that look like airline callsigns. */
export const NON_AIRLINE_PREFIXES = new Set([
  'RCH', 'CNV', 'PAT', 'SAM', 'RRR', 'HAF', 'GAF', 'AIO', 'BAF', 'IAM', 'FAF', 'NAF', 'ASY', 'CFC', 'MMF', 'PLF', 'EJA', 'LXJ', 'XAA', 'VJT', 'EJM', 'TVJ', 'JTL', 'NJE', 'LEE', 'KNIGHT',
]);
export const AIRLINER_CATEGORIES = new Set(['A3', 'A4', 'A5']);

export const isAirlineCallsign = (cs) => typeof cs === 'string' && AIRLINE_CALLSIGN_RE.test(cs);
export const isCargoCallsign = (cs) => typeof cs === 'string' && CARGO_PREFIXES.has(cs.slice(0, 3));

/** Returns { ok, reason } for a raw adsb.lol aircraft record. */
export function classifyAircraft(ac, { minAltFt = 5000 } = {}) {
  const callsign = (ac.flight || '').trim().toUpperCase();
  if (!isAirlineCallsign(callsign)) return { ok: false, reason: 'callsign-shape' };
  const pre = callsign.slice(0, 3);
  if (CARGO_PREFIXES.has(pre)) return { ok: false, reason: 'cargo' };
  if (NON_AIRLINE_PREFIXES.has(pre)) return { ok: false, reason: 'non-airline' };
  if (typeof ac.dbFlags === 'number' && (ac.dbFlags & 1)) return { ok: false, reason: 'military' };
  if (typeof ac.alt_baro !== 'number') return { ok: false, reason: 'ground-or-unknown-alt' };
  if (ac.alt_baro < minAltFt) return { ok: false, reason: 'low-altitude' };
  if (typeof ac.lat !== 'number' || typeof ac.lon !== 'number') return { ok: false, reason: 'no-position' };
  if (typeof ac.gs === 'number' && ac.gs < 100) return { ok: false, reason: 'slow' };
  const t = (ac.t || '').toUpperCase();
  const typeOk = AIRLINER_TYPES.has(t);
  const catOk = AIRLINER_CATEGORIES.has(ac.category);
  if (!typeOk && !catOk) return { ok: false, reason: 'not-airliner-type' };
  if (!typeOk && !t && !catOk) return { ok: false, reason: 'not-airliner-type' };
  return { ok: true, callsign };
}

// ---- route validation ----------------------------------------------------------------------
export const DEFAULT_VALIDATION = {
  minRouteKm: 200, minAltFt: 8000,
  minRemainingKm: 250,            // a plane already on final approach makes the question trivial and its 'destination' is the sky around you
  alnumMaxCrossTrackKm: 15, alnumMaxHeadingDeltaDeg: 15,   // ATC-style callsigns (RYR34SL, EZY29JH) map to routes less reliably: demand near-perfect agreement
  fractionMin: -0.02, fractionMax: 1.02,
  crossTrackFloorKm: 25, crossTrackFrac: 0.08, crossTrackCapKm: 250,
  maxHeadingDeltaDeg: 30,
  turnHeadingDeltaDeg: 100, turnNearAirportKm: 200, turnCrossTrackFloorKm: 30, turnCrossTrackFrac: 0.04,
  minDistToDestKm: 10,
};

/**
 * Validate a candidate route against the aircraft's actual state. Pure.
 * state: { lat, lng, trackDeg|null, altitudeFt|null, onGround? }
 * Returns { ok, reason?, metrics }.
 */
export function validateRoute(origin, destination, state, cfg = {}) {
  const c = { ...DEFAULT_VALIDATION, ...cfg };
  if (!origin || !destination) return { ok: false, reason: 'unknown-airport', metrics: null };
  if (origin.iata === destination.iata || origin.icao === destination.icao) return { ok: false, reason: 'same-airport', metrics: null };
  if (state.onGround || typeof state.altitudeFt !== 'number' || state.altitudeFt < c.minAltFt) return { ok: false, reason: 'on-ground', metrics: null };
  const g = routeGeometry(origin, destination, state);
  const toDestKm = haversineKm(state.lat, state.lng, destination.lat, destination.lng);
  const toOriginKm = haversineKm(state.lat, state.lng, origin.lat, origin.lng);
  const headingToDest = bearingDeg(state.lat, state.lng, destination.lat, destination.lng);
  const headingDeltaDeg = typeof state.trackDeg === 'number' ? angleDiffDeg(state.trackDeg, headingToDest) : null;
  const metrics = {
    method: 'great-circle+heading',
    crossTrackKm: Math.round(g.crossTrackKm * 10) / 10,
    headingDeltaDeg: headingDeltaDeg == null ? null : Math.round(headingDeltaDeg * 10) / 10,
    fractionAlong: Math.round(g.fractionAlong * 1000) / 1000,
    routeKm: Math.round(g.routeKm),
    corroboratedBy: [],
  };
  const fail = (reason) => ({ ok: false, reason, metrics });
  if (g.routeKm < c.minRouteKm) return fail('route-too-short');
  if (toDestKm < c.minDistToDestKm) return fail('at-destination');
  if (toDestKm < c.minRemainingKm) return fail('near-destination');
  if (g.fractionAlong < c.fractionMin || g.fractionAlong > c.fractionMax) return fail('not-along-route');
  const xtMax = Math.min(c.crossTrackCapKm, Math.max(c.crossTrackFloorKm, c.crossTrackFrac * g.routeKm));
  if (g.crossTrackKm > xtMax) return fail('off-route');
  if (headingDeltaDeg == null) return fail('no-heading');
  if (state.alnum && (g.crossTrackKm > c.alnumMaxCrossTrackKm || headingDeltaDeg > c.alnumMaxHeadingDeltaDeg)) return fail('weak-callsign-route');
  if (headingDeltaDeg > c.maxHeadingDeltaDeg) {
    const nearAirport = Math.min(toDestKm, toOriginKm) <= c.turnNearAirportKm;
    const strictXt = Math.min(c.turnCrossTrackFloorKm, Math.max(10, c.turnCrossTrackFrac * g.routeKm));
    if (!(nearAirport && headingDeltaDeg <= c.turnHeadingDeltaDeg && g.crossTrackKm <= strictXt)) return fail('heading-away');
  }
  return { ok: true, metrics };
}

// ---- tiny utilities ------------------------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const round = (n, d = 1) => Math.round(n * 10 ** d) / 10 ** d;

class Limiter {
  constructor(concurrency, gapMs) { this.c = concurrency; this.gap = gapMs; this.running = 0; this.q = []; this.last = 0; }
  run(fn) { return new Promise((res, rej) => { this.q.push({ fn, res, rej }); this._next(); }); }
  _next() {
    if (this.running >= this.c || !this.q.length) return;
    const job = this.q.shift(); this.running++;
    (async () => {
      const wait = this.last + this.gap - Date.now();
      if (wait > 0) await sleep(wait);
      this.last = Date.now();
      try { job.res(await job.fn()); } catch (e) { job.rej(e); } finally { this.running--; this._next(); }
    })();
  }
}

class UpstreamError extends Error {
  constructor(kind, message, status) { super(message); this.kind = kind; this.status = status; }
}

/**
 * createFlightApi({ airports, now, fetchImpl, ...options })
 *  airports: parsed airports.json OR an index from createAirportIndex
 *  options: routeSources (['adsbdb'] | ['vrs'] | both), vrsRoutes (Map), airlines (Map icao->{name,iata}),
 *           useRouteset, cacheTtlMs, routeTtlMs, negativeTtlMs, routeBudgetPerMin, concurrency, gapMs,
 *           ipLimitPerMin, maxCandidates, maxResolve, validation, adsbBudgetPerDay
 */
export function createFlightApi({
  airports, now = () => Date.now(), fetchImpl = globalThis.fetch,
  routeSources = ['adsbdb'], vrsRoutes = null, airlines = null, useRouteset = true,
  cacheTtlMs = 45_000, routeTtlMs = 6 * 3600_000, negativeTtlMs = 30 * 60_000,
  routeBudgetPerMin = 90, concurrency = 4, gapMs = 120, ipLimitPerMin = 30,
  maxCandidates = 12, maxResolve = 40, validation = {}, adsbBudgetPerDay = 450, timeoutMs = 10_000,
} = {}) {
  const idx = airports && typeof airports.byIcao === 'function' ? airports : createAirportIndex(airports);
  const useAdsbdb = routeSources.includes('adsbdb');
  const useVrs = routeSources.includes('vrs') && vrsRoutes;
  const routeCache = new Map();    // callsign -> { at, ttl, value|null }
  const nearbyCache = new Map();   // key -> { at, data }
  const inflight = new Map();      // key -> Promise
  const routeInflight = new Map(); // callsign -> Promise
  const ipHits = new Map();        // ip -> [timestamps]
  const limiter = new Limiter(concurrency, gapMs);
  const stats = { adsbLolRequests: 0, adsbdbRequests: 0, routesetRequests: 0, cacheHits: 0, routeCacheHits: 0, coalesced: 0 };
  let routeWindow = { start: now(), n: 0 };
  let adsbWindow = { start: now(), n: 0 };
  let adsbBlockedUntil = 0, adsbdbBlockedUntil = 0, routesetBlockedUntil = 0, routesetFails = 0;

  const fetchJson = async (url, opts = {}) => {
    let r;
    try {
      r = await fetchImpl(url, { ...opts, headers: { 'user-agent': USER_AGENT, accept: 'application/json', ...(opts.headers || {}) }, signal: opts.signal || AbortSignal.timeout(timeoutMs) });
    } catch (e) { throw new UpstreamError('upstream', `network error: ${e?.message || e}`); }
    const retryAfter = Number(r.headers?.get?.('retry-after')) || 0;
    const text = await r.text().catch(() => '');
    let json = null;
    if (text) { try { json = JSON.parse(text); } catch { json = undefined; } }
    return { status: r.status, ok: r.ok, json, text, retryAfter };
  };

  // ---- positions (adsb.lol) ----
  async function fetchAircraft(lat, lng, radiusNm) {
    const t = now();
    if (t < adsbBlockedUntil) throw new UpstreamError('ratelimited', 'adsb.lol rate limit active; try again later', 429);
    if (t - adsbWindow.start > 864e5) adsbWindow = { start: t, n: 0 };
    if (adsbWindow.n >= adsbBudgetPerDay) throw new UpstreamError('ratelimited', 'daily upstream request budget used up', 429);
    adsbWindow.n++; stats.adsbLolRequests++;
    const url = `${ADSB_LOL}/v2/point/${lat.toFixed(4)}/${lng.toFixed(4)}/${radiusNm}`;
    const r = await fetchJson(url);
    if (r.status === 429) { adsbBlockedUntil = now() + clamp(r.retryAfter || 60, 5, 3600) * 1000; throw new UpstreamError('ratelimited', 'adsb.lol returned 429', 429); }
    if (!r.ok) throw new UpstreamError('upstream', `adsb.lol HTTP ${r.status}`, r.status);
    if (!r.json || !Array.isArray(r.json.ac)) throw new UpstreamError('upstream', 'adsb.lol returned malformed JSON');
    return r.json.ac;
  }

  // ---- routes ----
  function routeBudgetOk() {
    const t = now();
    if (t - routeWindow.start > 60_000) routeWindow = { start: t, n: 0 };
    if (routeWindow.n >= routeBudgetPerMin) return false;
    routeWindow.n++; return true;
  }
  const airlineInfo = (icao, iata, name) => {
    const al = airlines?.get?.(icao);
    return { name: name ?? al?.name ?? null, iata: iata ?? al?.iata ?? null, icao: icao || null };
  };

  async function lookupAdsbdb(callsign) {
    if (now() < adsbdbBlockedUntil) return { transient: true };
    if (!routeBudgetOk()) return { transient: true };
    stats.adsbdbRequests++;
    const r = await limiter.run(() => fetchJson(`${ADSBDB}/v0/callsign/${encodeURIComponent(callsign)}`));
    if (r.status === 429) { adsbdbBlockedUntil = now() + clamp(r.retryAfter || 60, 5, 600) * 1000; return { transient: true }; }
    if (r.status === 404) return { value: null };
    if (!r.ok || r.json === undefined || r.json === null) return { transient: true };
    const fr = r.json?.response?.flightroute;
    if (!fr || !fr.origin || !fr.destination) return { value: null };
    return {
      value: {
        origin: { icao: fr.origin.icao_code, iata: fr.origin.iata_code },
        destination: { icao: fr.destination.icao_code, iata: fr.destination.iata_code },
        airline: fr.airline ? { name: fr.airline.name ?? null, iata: fr.airline.iata ?? null, icao: fr.airline.icao ?? null } : null,
        flightNumber: fr.callsign_iata || null,
        via: 'adsbdb',
      },
    };
  }

  function lookupVrs(callsign) {
    const e = vrsRoutes?.get(callsign);
    if (!e || e.codes.length < 2) return null;
    return { codes: e.codes, airline: e.airline, number: e.number };
  }

  /** Resolve all route sources for a callsign (cached, incl. negatives). */
  async function getRoute(callsign) {
    const c = routeCache.get(callsign);
    if (c && now() - c.at < c.ttl) { stats.routeCacheHits++; return c.value; }
    if (routeInflight.has(callsign)) return routeInflight.get(callsign);
    const p = (async () => {
      const value = { adsbdb: null, vrs: null, transient: false };
      if (useVrs) value.vrs = lookupVrs(callsign);
      if (useAdsbdb) {
        try { const r = await lookupAdsbdb(callsign); if (r.transient) value.transient = true; else value.adsbdb = r.value; }
        catch { value.transient = true; }
      }
      // transient failures are not cached for long (so we retry soon) but are cached briefly to avoid hammering
      const found = value.adsbdb || value.vrs;
      routeCache.set(callsign, { at: now(), ttl: value.transient && !found ? 20_000 : found ? routeTtlMs : negativeTtlMs, value });
      return value;
    })().finally(() => routeInflight.delete(callsign));
    routeInflight.set(callsign, p);
    return p;
  }

  /** Candidate [origin, destination, meta] pairs for a callsign, from the configured sources. */
  function routePairs(entry) {
    const pairs = [];
    if (entry.adsbdb) {
      const a = entry.adsbdb;
      const o = idx.byIcao(a.origin.icao) || idx.byIata(a.origin.iata), d = idx.byIcao(a.destination.icao) || idx.byIata(a.destination.iata);
      let vrsAgrees = null;
      if (entry.vrs) {
        const codes = entry.vrs.codes;
        vrsAgrees = false;
        for (let i = 0; i < codes.length - 1; i++) if (codes[i] === a.origin.icao && codes[i + 1] === a.destination.icao) vrsAgrees = true;
      }
      pairs.push({ o, d, via: 'adsbdb', airline: a.airline, flightNumber: a.flightNumber, vrsAgrees, raw: a });
    } else if (entry.vrs) {
      const codes = entry.vrs.codes;
      for (let i = 0; i < codes.length - 1; i++) {
        pairs.push({ o: idx.byIcao(codes[i]), d: idx.byIcao(codes[i + 1]), via: 'vrs', airlineCode: entry.vrs.airline, number: entry.vrs.number });
      }
    }
    return pairs;
  }

  // ---- routeset (adsb.lol), optional corroboration ----
  async function fetchRouteset(items) {
    if (!useRouteset || !items.length || now() < routesetBlockedUntil) return new Map();
    stats.routesetRequests++;
    const out = new Map();
    try {
      const r = await fetchJson(`${ADSB_LOL}/api/0/routeset`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ planes: items.map((a) => ({ callsign: a.callsign, lat: a.lat, lng: a.lng })) }),
      });
      if (!r.ok || !Array.isArray(r.json)) {
        // Observed 2026-12-10: HTTP 201 with an empty body. Back off so we do not keep calling an endpoint that gives nothing.
        if (++routesetFails >= 3) routesetBlockedUntil = now() + 10 * 60_000;
        return out;
      }
      routesetFails = 0;
      for (const it of r.json) {
        const cs = String(it?.callsign || '').trim().toUpperCase();
        const codes = typeof it?.airport_codes === 'string' ? it.airport_codes.split('-') : null;
        if (cs) out.set(cs, { codes, plausible: it.plausible });
      }
    } catch { /* corroboration is optional */ }
    return out;
  }

  // ---- main query ----
  async function buildCandidates(lat, lng, radiusKm, { max = maxCandidates, resolveLimit = maxResolve, queryPoint } = {}) {
    const radiusNm = clamp(Math.ceil(radiusKm / KM_PER_NM), 1, MAX_RADIUS_NM);
    const ac = await fetchAircraft(lat, lng, radiusNm);
    const q = queryPoint || { lat, lng };
    const capturedAt = new Date(now()).toISOString();
    const diag = { aircraft: ac.length, filtered: 0, routeNotFound: 0, rejected: {}, accepted: 0 };
    const pool = [];
    for (const a of ac) {
      const k = classifyAircraft(a);
      if (!k.ok) { diag.rejected[k.reason] = (diag.rejected[k.reason] || 0) + 1; continue; }
      const dist = haversineKm(q.lat, q.lng, a.lat, a.lon);
      if (dist > radiusKm) continue;
      pool.push({ a, callsign: k.callsign, dist });
    }
    pool.sort((x, y) => x.dist - y.dist);
    diag.filtered = pool.length;
    const todo = pool.slice(0, resolveLimit);
    const routeset = await fetchRouteset(todo.map((p) => ({ callsign: p.callsign, lat: p.a.lat, lng: p.a.lon })));
    const seen = new Set();
    const accepted = [];
    const bump = (r) => { diag.rejected[r] = (diag.rejected[r] || 0) + 1; };
    // resolve in distance order, in small parallel batches, stopping once we have enough
    for (let i = 0; i < todo.length && accepted.length < max; i += concurrency) {
      const batch = todo.slice(i, i + concurrency);
      const entries = await Promise.all(batch.map((p) => getRoute(p.callsign)));
      batch.forEach((p, j) => {
        if (accepted.length >= max) return;
        const entry = entries[j];
        const pairs = routePairs(entry);
        if (!pairs.length) { diag.routeNotFound++; return; }
        const a = p.a;
        const trackDeg = typeof a.track === 'number' ? a.track : typeof a.true_heading === 'number' ? a.true_heading : null;
        const state = { lat: a.lat, lng: a.lon, trackDeg, altitudeFt: a.alt_baro, onGround: a.alt_baro === 'ground', alnum: !/^[A-Z]{3}\d{1,4}$/.test(p.callsign) };
        let best = null, lastReason = 'no-route';
        for (const pr of pairs) {
          const v = validateRoute(pr.o, pr.d, state, validation);
          if (!v.ok) { lastReason = v.reason; continue; }
          if (!best || v.metrics.crossTrackKm < best.v.metrics.crossTrackKm) best = { pr, v };
        }
        if (!best) return bump(lastReason);
        const { pr, v } = best;
        const corro = [];
        if (pr.via === 'adsbdb' && pr.vrsAgrees === false) return bump('providers-disagree');
        if (pr.via === 'adsbdb' && pr.vrsAgrees === true) corro.push('vrs-standing-data');
        const rs = routeset.get(p.callsign);
        if (rs) {
          if (rs.plausible === 0 || rs.plausible === false) return bump('routeset-implausible');
          if (rs.codes && rs.codes.length >= 2) {
            const ok = rs.codes.some((c, k) => c === pr.o.icao && rs.codes[k + 1] === pr.d.icao);
            if (!ok) return bump('providers-disagree');
            corro.push('adsb.lol-routeset');
          }
        }
        const id = `live:${p.callsign}:${a.hex}:${pr.o.icao}-${pr.d.icao}:${new Date(now()).toISOString().slice(0, 10)}`;
        if (seen.has(p.callsign)) return;
        seen.add(p.callsign);
        let airline, flightNumber;
        if (pr.via === 'adsbdb') { airline = pr.airline; flightNumber = pr.flightNumber; }
        else {
          airline = airlineInfo(pr.airlineCode, airlines?.get?.(pr.airlineCode)?.iata ?? null, null);
          flightNumber = airline.iata ? `${airline.iata}${pr.number}` : null;
        }
        // never invent a flight number: only callsigns that are airline code + digits carry one; ATC-style ones (RYR34SL) do not
        if (!/^[A-Z]{3}\d{1,4}$/.test(p.callsign)) flightNumber = null;
        else if (flightNumber && !flightNumber.endsWith(p.callsign.slice(3))) flightNumber = airline?.iata ? `${airline.iata}${p.callsign.slice(3)}` : null;
        const sources = { positions: 'adsb.lol', route: pr.via === 'vrs' ? 'vrs-standing-data' : 'adsbdb' };
        const attribution = [...ATTRIBUTION, pr.via === 'vrs' ? ATTRIBUTION_VRS : ATTRIBUTION_ADSBDB];
        accepted.push({
          id, kind: 'live', capturedAt, source: sources, attribution, callsign: p.callsign, flightNumber,
          airline: airline || null,
          aircraft: { icaoType: a.t || null, description: describeType(a.t), registration: a.r || null },
          position: { lat: a.lat, lng: a.lon },
          altitudeFt: a.alt_baro, groundSpeedKt: typeof a.gs === 'number' ? a.gs : null,
          headingDeg: typeof a.track === 'number' ? a.track : typeof a.true_heading === 'number' ? a.true_heading : null,
          distanceKm: round(p.dist, 1),
          origin: pr.o, destination: pr.d,
          routeCheck: { ...v.metrics, corroboratedBy: corro },
        });
        diag.accepted++;
      });
    }
    return { capturedAt, radiusKm, candidates: accepted, diag };
  }

  /** Cached/coalesced nearby query. Throws UpstreamError. Returns the response body. */
  async function nearby(lat, lng, radiusKm, opts = {}) {
    // Upstream is queried at a rounded centre so nearby players share one cache entry; distances are recomputed per caller.
    const cLat = Math.round(lat * 10) / 10, cLng = Math.round(lng * 10) / 10;
    const rKm = clamp(Math.round(radiusKm / 10) * 10 || 10, 10, MAX_RADIUS_NM * KM_PER_NM);
    const slack = haversineKm(lat, lng, cLat, cLng) + 1;
    const key = `${cLat}|${cLng}|${rKm}|${opts.max || ''}|${opts.resolveLimit || ''}`;
    let entry = nearbyCache.get(key);
    if (!(entry && now() - entry.at < cacheTtlMs)) {
      if (inflight.has(key)) { stats.coalesced++; entry = await inflight.get(key); }
      else {
        const p = buildCandidates(cLat, cLng, rKm + slack, { ...opts, queryPoint: { lat: cLat, lng: cLng } })
          .then((data) => { const e = { at: now(), data }; nearbyCache.set(key, e); return e; })
          .finally(() => inflight.delete(key));
        inflight.set(key, p);
        entry = await p;
      }
    } else stats.cacheHits++;
    const cands = entry.data.candidates
      .map((c) => ({ ...c, distanceKm: round(haversineKm(lat, lng, c.position.lat, c.position.lng), 1) }))
      .filter((c) => c.distanceKm <= radiusKm)
      .sort((x, y) => x.distanceKm - y.distanceKm);
    const sourcesUsed = new Set(cands.flatMap((c) => [c.source.route]));
    return {
      ok: true, kind: 'live', capturedAt: entry.data.capturedAt, radiusKm,
      source: { positions: 'adsb.lol', route: routeSources.join('+') },
      attribution: [...ATTRIBUTION, ...(useAdsbdb ? [ATTRIBUTION_ADSBDB] : []), ...(sourcesUsed.has('vrs-standing-data') || useVrs ? [ATTRIBUTION_VRS] : [])],
      candidates: cands, diag: entry.data.diag,
    };
  }

  // ---- HTTP ----
  function send(res, status, body, headers = {}) {
    const text = JSON.stringify(body);
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'access-control-allow-origin': '*', ...headers });
    res.end(text);
  }
  function ipAllowed(ip) {
    const t = now();
    const arr = (ipHits.get(ip) || []).filter((x) => t - x < 60_000);
    if (arr.length >= ipLimitPerMin) { ipHits.set(ip, arr); return false; }
    arr.push(t); ipHits.set(ip, arr);
    if (ipHits.size > 5000) for (const [k, v] of ipHits) if (!v.length || t - v[v.length - 1] > 60_000) ipHits.delete(k);
    return true;
  }

  async function handle(req, res) {
    try {
      const url = new URL(req.url || '/', 'http://localhost');
      if (req.method === 'OPTIONS') { res.writeHead(204, { 'access-control-allow-origin': '*', 'access-control-allow-methods': 'GET' }); return res.end(); }
      if (url.pathname === '/api/flights/health') {
        return send(res, 200, { ok: true, airports: idx.size, routeSources, stats, caches: { nearby: nearbyCache.size, routes: routeCache.size }, time: new Date(now()).toISOString() });
      }
      if (url.pathname !== '/api/flights/nearby') return send(res, 404, { ok: false, error: 'not-found', message: 'unknown endpoint' });
      if (req.method !== 'GET') return send(res, 405, { ok: false, error: 'bad-request', message: 'GET only' });
      const ip = req.socket?.remoteAddress || 'unknown';
      if (!ipAllowed(ip)) return send(res, 429, { ok: false, error: 'ratelimited', message: 'Too many requests, slow down.' }, { 'retry-after': '30' });
      const lat = Number(url.searchParams.get('lat')), lng = Number(url.searchParams.get('lng'));
      const radiusKm = url.searchParams.has('radiusKm') ? Number(url.searchParams.get('radiusKm')) : 120;
      if (![lat, lng, radiusKm].every(Number.isFinite) || Math.abs(lat) > 90 || Math.abs(lng) > 180 || radiusKm <= 0) {
        return send(res, 400, { ok: false, error: 'bad-request', message: 'lat, lng and radiusKm must be valid numbers' });
      }
      const rk = Math.min(radiusKm, MAX_RADIUS_NM * KM_PER_NM);
      let body;
      try { body = await nearby(lat, lng, rk); }
      catch (e) {
        if (e instanceof UpstreamError && e.kind === 'ratelimited') return send(res, 429, { ok: false, error: 'ratelimited', message: e.message }, { 'retry-after': '60' });
        return send(res, 502, { ok: false, error: 'upstream', message: e?.message || 'upstream failure' });
      }
      if (!body.candidates.length) return send(res, 404, { ok: false, error: 'none', message: 'No route-verified passenger flights found in this radius right now.', radiusKm: rk, diag: body.diag });
      return send(res, 200, body, { 'cache-control': 'public, max-age=20' });
    } catch (e) {
      try { send(res, 500, { ok: false, error: 'upstream', message: 'internal error' }); } catch { /* ignore */ }
    }
  }

  return { handle, nearby, getRoute, health: () => ({ stats }), stats, airports: idx, _caches: { nearbyCache, routeCache } };
}
