// Builds public/data/{admin1,places}.json from Natural Earth (admin-1 polygons, public domain) and GeoNames (cities5000, CC BY 4.0).
// usage: node scripts/build-places.mjs <dir with ne_10m_admin_1_states_provinces.geojson, cities5000.txt, admin1CodesASCII.txt, countryInfo.txt>
import fs from 'fs';
import path from 'path';
const dir = process.argv[2], out = new URL('../public/data/', import.meta.url).pathname;
fs.mkdirSync(out, { recursive: true });

// ---- admin-1: label point + coarsely simplified rings (0.03 deg radial filter, 0.01 deg ints) for point-in-polygon
const TOL = 7;
const gj = JSON.parse(fs.readFileSync(path.join(dir, 'ne_10m_admin_1_states_provinces.geojson'), 'utf8'));
const simp = (ring) => {
  const q = ring.map(([x, y]) => [Math.round(x * 100), Math.round(y * 100)]);
  const o = [q[0]];
  for (let i = 1; i < q.length - 1; i++) if (Math.hypot(q[i][0] - o[o.length - 1][0], q[i][1] - o[o.length - 1][1]) >= TOL) o.push(q[i]);
  o.push(q[q.length - 1]);
  return o.length >= 4 ? o.flat() : null;
};
const admin = [];
for (const f of gj.features) {
  const p = f.properties, polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  const rings = polys.map((poly) => poly.map(simp).filter(Boolean)).filter((r) => r.length);
  if (!rings.length || !p.name) continue;
  // NE's area field is empty in this layer: approximate km^2 from the outer rings (shoelace in degrees x cos(lat) x 111.32 km)
  const ringKm2 = (flat) => { let a = 0; for (let i = 0, n = flat.length; i < n; i += 2) { const j = (i + 2) % n; a += flat[i] * flat[j + 1] - flat[j] * flat[i + 1]; } const lat = ((flat[1] + flat[Math.floor(flat.length / 4) * 2 + 1]) / 2) / 100; return Math.abs(a / 2) / 1e4 * Math.cos((lat * Math.PI) / 180) * 111.32 * 111.32; };
  const area = Math.round(rings.reduce((sum, poly) => sum + ringKm2(poly[0]), 0));
  admin.push({ n: p.name, c: p.admin, cc: p.iso_a2, la: +(+p.latitude).toFixed(3), lo: +(+p.longitude).toFixed(3), r: p.scalerank ?? 5, lr: p.labelrank ?? 5, a: area, p: rings });
}
fs.writeFileSync(out + 'admin1.json', JSON.stringify(admin));

// ---- GeoNames populated places
const cn = {}; for (const l of fs.readFileSync(path.join(dir, 'countryInfo.txt'), 'utf8').split('\n')) { if (!l || l[0] === '#') continue; const c = l.split('\t'); cn[c[0]] = c[4]; }
const a1 = {}; for (const l of fs.readFileSync(path.join(dir, 'admin1CodesASCII.txt'), 'utf8').split('\n')) { const c = l.split('\t'); if (c[0]) a1[c[0]] = c[1]; }
const countries = [], cIdx = {}, states = [], sIdx = {};
const idx = (arr, map, k) => (map[k] ??= arr.push(k) - 1);
const rows = [];
for (const l of fs.readFileSync(path.join(dir, 'cities5000.txt'), 'utf8').split('\n')) {
  if (!l) continue;
  const c = l.split('\t'), pop = +c[14], fc = c[7];
  rows.push([c[1], +c[4], +c[5], pop, idx(countries, cIdx, cn[c[8]] ?? c[8]), idx(states, sIdx, a1[`${c[8]}.${c[10]}`] ?? ''), fc === 'PPLC' ? 2 : fc === 'PPLA' ? 1 : 0]);
}
rows.sort((x, y) => y[3] - x[3]);
fs.writeFileSync(out + 'places.json', JSON.stringify({ countries, states, n: rows.map((r) => r[0]), la: rows.map((r) => Math.round(r[1] * 1000)), lo: rows.map((r) => Math.round(r[2] * 1000)), pop: rows.map((r) => r[3]), c: rows.map((r) => r[4]), s: rows.map((r) => r[5]), k: rows.map((r) => r[6]) }));
console.log('admin1', admin.length, 'places', rows.length);
