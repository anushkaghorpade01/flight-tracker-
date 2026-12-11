/**
 * Street-level imagery providers. A provider only has to implement
 *   nearby(lat, lng, radiusM, signal) -> Promise<Item[]>
 * where Item = { id, lat, lng, heading, pano, fov, url, date, author, license, provider }
 *   heading : compass bearing (deg) of the image centre (u = 0.5 for a panorama)
 *   pano    : genuine 360 x 180 equirectangular panorama (never inferred from an ordinary photo)
 *   fov     : horizontal field of view of an ordinary photo (deg); null if unknown
 * Add a provider here and select it with ?street= or VITE_STREET_PROVIDER.
 */
const R_EARTH = 6371000;
export const distM = (la1, lo1, la2, lo2) => {
  const r = Math.PI / 180, dy = (la2 - la1) * r, dx = (lo2 - lo1) * r * Math.cos(((la1 + la2) / 2) * r);
  return Math.hypot(dx, dy) * R_EARTH;
};
export const bearingDeg = (la1, lo1, la2, lo2) => {
  const r = Math.PI / 180, dy = (la2 - la1) * r, dx = (lo2 - lo1) * r * Math.cos(((la1 + la2) / 2) * r);
  return (Math.atan2(dx, dy) * 180 / Math.PI + 360) % 360;
};

const panoramax = {
  name: 'Panoramax',
  needsKey: false,
  attribution: [{ text: 'Street imagery © Panoramax contributors, CC BY-SA 4.0', href: 'https://panoramax.fr' }],
  async nearby(lat, lng, radiusM, signal) {
    const base = import.meta.env.VITE_PANORAMAX_URL ?? 'https://api.panoramax.xyz';
    const r = await fetch(`${base}/api/search?limit=100&place_position=${lng},${lat}&place_distance=0-${Math.round(radiusM)}`, { signal });
    if (!r.ok) throw new Error(`Panoramax ${r.status}`);
    const d = await r.json();
    return (d.features ?? []).map((f) => {
      const p = f.properties, io = p['pers:interior_orientation'] ?? {}, dim = io.sensor_array_dimensions ?? [0, 0];
      const pano = io.field_of_view === 360 || (dim[0] > 0 && Math.abs(dim[0] / dim[1] - 2) < 0.02);
      return {
        id: f.id, lng: f.geometry.coordinates[0], lat: f.geometry.coordinates[1], heading: p['view:azimuth'] ?? 0,
        pano, fov: pano ? 360 : io.field_of_view ?? null, url: f.assets?.sd?.href ?? f.assets?.hd?.href,
        date: p.datetime, author: p['geovisio:producer'], license: p.license ?? 'CC-BY-SA-4.0', provider: 'panoramax',
      };
    }).filter((x) => x.url);
  },
};

const mapillary = {
  name: 'Mapillary',
  needsKey: true,
  attribution: [{ text: 'Street imagery © Mapillary contributors, CC BY-SA 4.0', href: 'https://www.mapillary.com' }],
  async nearby(lat, lng, radiusM, signal, key) {
    const dLat = radiusM / 111320, dLng = radiusM / (111320 * Math.cos((lat * Math.PI) / 180));
    const bbox = [lng - dLng, lat - dLat, lng + dLng, lat + dLat].map((v) => v.toFixed(6)).join(',');   // must stay < 0.01 sq deg
    const fields = 'id,computed_geometry,geometry,computed_compass_angle,compass_angle,is_pano,thumb_2048_url,captured_at,creator';
    const r = await fetch(`https://graph.mapillary.com/images?fields=${fields}&bbox=${bbox}&limit=100`, { signal, headers: { Authorization: `OAuth ${key}` } });
    if (!r.ok) throw new Error(`Mapillary ${r.status}`);
    const d = await r.json();
    return (d.data ?? []).map((f) => {
      const g = (f.computed_geometry ?? f.geometry)?.coordinates;
      return g && f.thumb_2048_url ? {
        id: f.id, lng: g[0], lat: g[1], heading: f.computed_compass_angle ?? f.compass_angle ?? 0, pano: !!f.is_pano, fov: f.is_pano ? 360 : null,
        url: f.thumb_2048_url, date: f.captured_at, author: f.creator?.username, license: 'CC-BY-SA-4.0', provider: 'mapillary',
      } : null;
    }).filter(Boolean);
  },
};

export const STREET_PROVIDERS = { panoramax, mapillary };

/** null => street view disabled (feature flag off, unknown provider, or a key-based provider without a key). */
export function resolveStreetProvider() {
  const q = new URLSearchParams(location.search);
  const id = q.get('street') ?? import.meta.env.VITE_STREET_PROVIDER ?? 'off';
  if (id === 'off') return null;
  const p = STREET_PROVIDERS[id];
  if (!p) { console.warn(`Unknown street provider "${id}"`); return null; }
  const key = q.get('mkey') ?? import.meta.env.VITE_MAPILLARY_TOKEN ?? '';
  if (p.needsKey && !key) { console.warn(`${p.name}: set VITE_MAPILLARY_TOKEN (free client token). Street view disabled.`); return null; }
  return { id, name: p.name, attribution: p.attribution, nearby: (la, lo, r, sig) => p.nearby(la, lo, r, sig, key) };
}
