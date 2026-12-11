// Pure great-circle helpers (browser + node). Distances in km, angles in degrees.
export const R_EARTH_KM = 6371.0088;
const rad = (d) => (d * Math.PI) / 180;
const deg = (r) => (r * 180) / Math.PI;

export function haversineKm(lat1, lng1, lat2, lng2) {
  const dLat = rad(lat2 - lat1), dLng = rad(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R_EARTH_KM * Math.asin(Math.min(1, Math.sqrt(a)));
}

/** Initial bearing from point 1 to point 2, 0..360. */
export function bearingDeg(lat1, lng1, lat2, lng2) {
  const f1 = rad(lat1), f2 = rad(lat2), dl = rad(lng2 - lng1);
  const y = Math.sin(dl) * Math.cos(f2);
  const x = Math.cos(f1) * Math.sin(f2) - Math.sin(f1) * Math.cos(f2) * Math.cos(dl);
  return (deg(Math.atan2(y, x)) + 360) % 360;
}

/** Smallest absolute difference between two bearings, 0..180. */
export function angleDiffDeg(a, b) {
  const d = Math.abs(((a - b) % 360) + 360) % 360;
  return d > 180 ? 360 - d : d;
}

/** Point at fraction f (0..1) along the great circle a->b. */
export function intermediatePoint(lat1, lng1, lat2, lng2, f) {
  const d = haversineKm(lat1, lng1, lat2, lng2) / R_EARTH_KM;
  if (d < 1e-9) return { lat: lat1, lng: lng1 };
  const f1 = rad(lat1), l1 = rad(lng1), f2 = rad(lat2), l2 = rad(lng2);
  const A = Math.sin((1 - f) * d) / Math.sin(d), B = Math.sin(f * d) / Math.sin(d);
  const x = A * Math.cos(f1) * Math.cos(l1) + B * Math.cos(f2) * Math.cos(l2);
  const y = A * Math.cos(f1) * Math.sin(l1) + B * Math.cos(f2) * Math.sin(l2);
  const z = A * Math.sin(f1) + B * Math.sin(f2);
  return { lat: deg(Math.atan2(z, Math.sqrt(x * x + y * y))), lng: deg(Math.atan2(y, x)) };
}

/**
 * Position of point P relative to the great circle A->B.
 * crossTrackKm: absolute perpendicular distance to the great circle.
 * alongKm: signed distance along A->B of the foot of the perpendicular (from A).
 * fractionAlong: alongKm / routeKm (0 at A, 1 at B).
 */
export function routeGeometry(a, b, p) {
  const routeKm = haversineKm(a.lat, a.lng, b.lat, b.lng);
  const d13 = haversineKm(a.lat, a.lng, p.lat, p.lng) / R_EARTH_KM;
  const t13 = rad(bearingDeg(a.lat, a.lng, p.lat, p.lng));
  const t12 = rad(bearingDeg(a.lat, a.lng, b.lat, b.lng));
  const xt = Math.asin(Math.max(-1, Math.min(1, Math.sin(d13) * Math.sin(t13 - t12))));
  const along = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(xt)))) * Math.sign(Math.cos(t13 - t12)) * R_EARTH_KM;
  return {
    routeKm,
    crossTrackKm: Math.abs(xt) * R_EARTH_KM,
    alongKm: Number.isFinite(along) ? along : 0,
    fractionAlong: routeKm > 0 ? (Number.isFinite(along) ? along : 0) / routeKm : 0,
  };
}
