/**
 * Neighbourhood-level names via OpenStreetMap Nominatim reverse geocoding (free, no key, CORS open).
 * Used politely: only after the crosshair has dwelt on a spot, only at neighbourhood zoom, one request in flight, >= 1.1 s
 * between requests (the public instance allows 1/s), results cached per ~200 m cell, 60 s back-off after any error.
 * Disable with ?geocode=off. Data (c) OpenStreetMap contributors, ODbL.
 */
const CELL = 0.002, DWELL_MS = 700, GAP_MS = 1100;
export class Geocoder {
  constructor({ enabled = true } = {}) { this.enabled = enabled; this.cache = new Map(); this.pending = null; this.cell = null; this.since = 0; this.lastReq = 0; this.backoff = 0; this.requests = 0; this.ctl = null; }
  #key(lat, lng) { return `${Math.round(lat / CELL)}|${Math.round(lng / CELL)}`; }
  /** Cached detail for a position, or null. */
  get(lat, lng) { return this.cache.get(this.#key(lat, lng)) ?? null; }
  /** Call every pointer update with the crosshair position; it decides whether to hit the network. */
  poke(lat, lng, now, wanted) {
    if (!this.enabled || !wanted) { this.cell = null; this.ctl?.abort(); return; }
    const k = this.#key(lat, lng);
    if (k !== this.cell) { this.cell = k; this.since = now; this.ctl?.abort(); return; }      // moved: restart the dwell
    if (this.cache.has(k) || this.pending === k || now - this.since < DWELL_MS || now < this.backoff || now - this.lastReq < GAP_MS) return;
    this.#fetch(k, lat, lng, now);
  }
  async #fetch(k, lat, lng, now) {
    this.pending = k; this.lastReq = now; this.requests++;
    const ctl = this.ctl = new AbortController();
    try {
      const r = await fetch(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&addressdetails=1&accept-language=en&lat=${lat.toFixed(6)}&lon=${lng.toFixed(6)}`, { signal: ctl.signal });
      if (!r.ok) throw new Error(r.status);
      const a = (await r.json()).address ?? {};
      const local = a.suburb ?? a.neighbourhood ?? a.quarter ?? a.city_district ?? a.village ?? a.hamlet ?? null;
      const parent = a.city ?? a.town ?? a.municipality ?? a.state_district ?? a.county ?? null;
      this.cache.set(k, { local, parent, road: a.road ?? null });
      if (this.cache.size > 300) this.cache.delete(this.cache.keys().next().value);
    } catch (e) { if (e.name !== 'AbortError') this.backoff = performance.now() + 60000; }
    finally { if (this.pending === k) this.pending = null; }
  }
}
