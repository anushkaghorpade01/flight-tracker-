/** Distance and scoring. Pure functions; the curve is configurable. */
export const SCORING = {
  rounds: 5,
  maxPoints: 5000,
  fullRadiusKm: 25,      // within this distance of the destination airport: full points
  scaleKm: 1500,         // e^-1 of the points remain at fullRadiusKm + scaleKm; generous when near, ~0 across an ocean
  exponent: 1,           // >1 flattens the top and falls off faster in the tail (e.g. 1.5), <1 is more forgiving at range
};

const R = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;
export function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(a)));
}
export function scoreForDistance(km, cfg = SCORING) {
  if (!Number.isFinite(km) || km < 0) return 0;
  if (km <= cfg.fullRadiusKm) return cfg.maxPoints;
  const x = (km - cfg.fullRadiusKm) / cfg.scaleKm;
  return Math.max(0, Math.round(cfg.maxPoints * Math.exp(-Math.pow(x, cfg.exponent))));
}
export const maxTotal = (cfg = SCORING) => cfg.maxPoints * cfg.rounds;

/** Initial bearing (deg, 0 = north) from point 1 to point 2. */
export function bearingDeg(lat1, lng1, lat2, lng2) {
  const p1 = rad(lat1), p2 = rad(lat2), dl = rad(lng2 - lng1);
  const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
/** Point at fraction t along the great circle a -> b. */
export function interpolate(a, b, t) {
  const p1 = rad(a.lat), l1 = rad(a.lng), p2 = rad(b.lat), l2 = rad(b.lng);
  const d = haversineKm(a.lat, a.lng, b.lat, b.lng) / R;
  if (d < 1e-9) return { lat: a.lat, lng: a.lng };
  const A = Math.sin((1 - t) * d) / Math.sin(d), B = Math.sin(t * d) / Math.sin(d);
  const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
  const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
  const z = A * Math.sin(p1) + B * Math.sin(p2);
  return { lat: (Math.atan2(z, Math.hypot(x, y)) * 180) / Math.PI, lng: (Math.atan2(y, x) * 180) / Math.PI };
}
export const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
export const compass = (deg) => COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
