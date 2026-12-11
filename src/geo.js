import { feature } from 'topojson-client';

/**
 * Offline geographic index: countries (Natural Earth via world-atlas, polygons), states/provinces (Natural Earth admin-1,
 * simplified polygons + label points) and ~70k populated places (GeoNames cities5000, CC BY 4.0). Built by
 * scripts/build-places.mjs into public/data and loaded lazily. Nothing is fetched while moving: lookups and label queries
 * run on in-memory arrays with a 1-degree grid for places.
 */
const BASE = import.meta.env.BASE_URL;
const D2R = Math.PI / 180, R_KM = 6371;
const hav = (la1, lo1, la2, lo2) => {                      // great-circle km
  const a = Math.sin(((la2 - la1) * D2R) / 2) ** 2 + Math.cos(la1 * D2R) * Math.cos(la2 * D2R) * Math.sin(((lo2 - lo1) * D2R) / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.min(1, Math.sqrt(a)));
};

function inRing(ring, x, y) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}
const inPoly = (poly, x, y) => inRing(poly[0], x, y) && !poly.slice(1).some((h) => inRing(h, x, y));
const bbox = (ring) => { let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9; for (const [x, y] of ring) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } return [x0, y0, x1, y1]; };
function centroid(ring) {                                   // polygon centroid (planar; fine for label placement)
  let a = 0, cx = 0, cy = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const f = ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1]; a += f; cx += (ring[j][0] + ring[i][0]) * f; cy += (ring[j][1] + ring[i][1]) * f; }
  return a ? [cx / (3 * a), cy / (3 * a), Math.abs(a / 2)] : [ring[0][0], ring[0][1], 0];
}

class GeoIndex {
  constructor() { this.ready = { countries: false, admin: false, places: false }; this.loading = null; this.countries = []; this.admin = []; this.places = null; this.grid = new Map(); }

  /** Start loading everything (idempotent). */
  load() {
    return (this.loading ??= Promise.all([this.#loadCountries(), this.#loadAdmin(), this.#loadPlaces()]));
  }

  async #loadCountries() {
    try {
      const m = await import('world-atlas/countries-50m.json'); const topo = m.default ?? m;
      this.countries = feature(topo, topo.objects.countries).features.map((f) => {
        const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
        let best = null;
        for (const p of polys) { const c = centroid(p[0]); if (!best || c[2] > best[2]) best = c; }
        return { name: f.properties.name, polys, boxes: polys.map((p) => bbox(p[0])), la: best[1], lo: best[0], area: polys.reduce((s, p) => s + centroid(p[0])[2], 0) };
      });
    } catch { this.countries = []; }
    this.ready.countries = true;
  }

  async #loadAdmin() {
    try {
      const a = await (await fetch(`${BASE}data/admin1.json`)).json();
      this.admin = a.map((s) => ({ name: s.n, country: s.c, la: s.la, lo: s.lo, area: s.a, rank: s.lr,
        polys: s.p.map((poly) => poly.map((flat) => { const r = []; for (let i = 0; i < flat.length; i += 2) r.push([flat[i] / 100, flat[i + 1] / 100]); return r; })) }));
      for (const s of this.admin) s.boxes = s.polys.map((p) => bbox(p[0]));
    } catch (e) { console.warn('admin-1 data unavailable', e); }
    this.ready.admin = true;
  }

  async #loadPlaces() {
    try {
      const p = await (await fetch(`${BASE}data/places.json`)).json();
      this.places = p;
      const n = p.n.length;                                  // rows are sorted by population, so each grid cell list is too
      for (let i = 0; i < n; i++) {
        const k = Math.floor(p.la[i] / 1000 + 90) * 360 + Math.floor(p.lo[i] / 1000 + 180);
        let c = this.grid.get(k); if (!c) this.grid.set(k, (c = [])); c.push(i);
      }
    } catch (e) { console.warn('places data unavailable', e); }
    this.ready.places = true;
  }

  placeAt(i) { const p = this.places; return { name: p.n[i], lat: p.la[i] / 1000, lng: p.lo[i] / 1000, pop: p.pop[i], country: p.countries[p.c[i]], state: p.states[p.s[i]], kind: p.k[i] }; }

  /** Populated places with population >= minPop within angDeg of (lat,lng), most populous first (max `limit`). */
  placesNear(lat, lng, angDeg, minPop, limit = 400) {
    if (!this.places) return [];
    const p = this.places, out = [];
    const la0 = Math.max(-90, Math.floor(lat - angDeg)), la1 = Math.min(89, Math.floor(lat + angDeg));
    const wide = angDeg >= 60 || Math.abs(lat) + angDeg > 80;
    const dl = wide ? 180 : angDeg / Math.max(0.05, Math.cos(Math.min(85, Math.abs(lat) + angDeg) * D2R));
    for (let la = la0; la <= la1; la++) {
      for (let lo = Math.floor(lng - dl); lo <= Math.floor(lng + dl); lo++) {
        const c = this.grid.get((la + 90) * 360 + (((lo + 180) % 360) + 360) % 360);
        if (!c) continue;
        for (const i of c) { if (p.pop[i] < minPop) break; out.push(i); }
      }
    }
    const km = angDeg * D2R * R_KM;
    const res = [];
    for (const i of out) if (hav(lat, lng, p.la[i] / 1000, p.lo[i] / 1000) <= km) res.push(i);
    res.sort((a, b) => p.pop[b] - p.pop[a]);
    return res.slice(0, limit);
  }

  /** Country / state containing (lat,lng); falls back to the nearest label point so coastlines never read as "nowhere". */
  #contain(list, lat, lng, filter) {
    for (const c of list) {
      if (filter && !filter(c)) continue;
      for (let i = 0; i < c.polys.length; i++) {
        const b = c.boxes[i];
        if (lng < b[0] || lng > b[2] || lat < b[1] || lat > b[3]) continue;
        if (inPoly(c.polys[i], lng, lat)) return c;
      }
    }
    return null;
  }

  /**
   * Hierarchical lookup for the crosshair. radiusKm = visible radius (zoom-based) decides how specific to be.
   * -> { text, country, state, place, parts }
   */
  lookup(lat, lng, radiusKm) {
    let country = this.#contain(this.countries, lat, lng);
    if (!country && this.countries.length) {                // coast mismatch of the 50m polygons: nearest country within 60 km
      let best = 60;
      for (const c of this.countries) for (let i = 0; i < c.polys.length; i++) {
        const b = c.boxes[i]; if (lng < b[0] - 1 || lng > b[2] + 1 || lat < b[1] - 1 || lat > b[3] + 1) continue;
        for (const [x, y] of c.polys[i][0]) { const d = hav(lat, lng, y, x); if (d < best) { best = d; country = c; } }
      }
    }
    const cname = country?.name ?? null;
    const state = this.admin.length ? this.#contain(this.admin, lat, lng, cname ? (s) => s.country === cname || s.country.startsWith(cname) || cname.startsWith(s.country) : null) : null;
    // nearest populated place whose urban radius covers the crosshair
    let place = null;
    if (this.places && radiusKm < 900) {
      let bestD = 1e9;
      for (const i of this.placesNear(lat, lng, 0.4, 5000, 60)) {
        const pp = this.placeAt(i), d = hav(lat, lng, pp.lat, pp.lng), reach = Math.min(30, Math.max(3, 4 * Math.log10(pp.pop / 1000)));
        if (d < reach && d < bestD) { bestD = d; place = pp; }
      }
    }
    const sname = state?.name ?? place?.state ?? null;
    let parts;
    if (radiusKm > 2200 || (!sname && !place)) parts = [cname];
    else if (radiusKm > 700 || !place) parts = [sname, cname];
    else parts = [place.name, place.state && place.state !== place.name ? place.state : cname];
    parts = parts.filter(Boolean);
    return { text: parts.join(', '), country: cname, state: sname, place: place?.name ?? null, parts };
  }

  /** Label candidates for the visible area. Tier is chosen from the visible radius, not the globe's on-screen size. */
  candidates(lat, lng, radiusKm) {
    const out = [];
    const angDeg = Math.min(100, ((radiusKm * 1.35) / R_KM) / D2R);
    const near = (la, lo) => hav(lat, lng, la, lo) <= radiusKm * 1.35;
    const push = (o) => out.push(o);
    // countries
    if (radiusKm > 450) for (const c of this.countries) {
      if (radiusKm < 2200 && c.area < 2) continue;
      if (c.area < (radiusKm > 5000 ? 8 : radiusKm > 2200 ? 3 : 0.3)) continue;
      if (near(c.la, c.lo) || radiusKm > 6000) push({ kind: 'country', text: c.name, lat: c.la, lng: c.lo, prio: 1e9 + c.area });
    }
    // states / provinces
    if (radiusKm <= 3000 && radiusKm > 60) for (const s of this.admin) {
      if (!near(s.la, s.lo)) continue;
      if (radiusKm > 1500 && s.area < 50000) continue;
      if (radiusKm > 700 && s.area < 8000) continue;
      if (radiusKm > 250 && s.area < 2500) continue;
      push({ kind: 'state', text: s.name, lat: s.la, lng: s.lo, prio: 5e8 + s.area });
    }
    // populated places
    const minPop = radiusKm > 2200 ? Infinity : radiusKm > 700 ? 3e6 : radiusKm > 250 ? 7e5 : radiusKm > 80 ? 1.5e5 : radiusKm > 20 ? 3e4 : 5000;
    if (minPop !== Infinity && this.places) for (const i of this.placesNear(lat, lng, angDeg, minPop, 120)) {
      const pp = this.placeAt(i);
      push({ kind: pp.pop > 1e6 ? 'city' : 'town', text: pp.name, lat: pp.lat, lng: pp.lng, prio: pp.pop + pp.kind * 1e5 });
    }
    return out;
  }
}

export const geoIndex = new GeoIndex();
