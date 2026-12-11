/**
 * Satellite tile providers (Web-Mercator XYZ). Add one here and select it with VITE_TILE_PROVIDER or ?provider=.
 * `url(x, y, level, key)` must return an image URL; `attribution` is shown whenever tiles are on screen.
 * Check each provider's terms before shipping: free plans typically limit commercial use and request volume.
 */
export const PROVIDERS = {
  maptiler: {
    name: 'MapTiler Satellite',
    needsKey: true,
    maxLevel: 20,           // dataset max is 22, but real ground resolution is 5-50 cm/px in cities, ~1 m / ~2 m elsewhere (level ~17-20)
    url: (x, y, l, key) => `https://api.maptiler.com/tiles/satellite-v2/${l}/${x}/${y}.jpg?key=${encodeURIComponent(key)}`,
    attribution: [
      { text: '© MapTiler', href: 'https://www.maptiler.com/copyright/' },
      { text: '© OpenStreetMap contributors', href: 'https://www.openstreetmap.org/copyright' },
    ],
  },
  // Development comparison only (no key). Review Esri's terms before any real use.
  esri: {
    name: 'Esri World Imagery',
    needsKey: false,
    maxLevel: 19,           // real imagery over big cities; level 20+ returns a "data not available" placeholder
    url: (x, y, l) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${l}/${y}/${x}`,
    attribution: [{ text: 'Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community', href: 'https://www.esri.com/en-us/legal/terms/full-master-agreement' }],
  },
};

/** Resolve the active provider from the URL / env. Returns null (=> Blue Marble only) if it needs a key we don't have. */
export function resolveProvider() {
  const q = new URLSearchParams(location.search);
  const id = q.get('provider') ?? import.meta.env.VITE_TILE_PROVIDER ?? 'maptiler';
  const p = PROVIDERS[id];
  if (!p) { console.warn(`Unknown tile provider "${id}"`); return null; }
  const key = q.get('key') ?? import.meta.env.VITE_MAPTILER_KEY ?? '';
  if (p.needsKey && !key) { console.warn(`${p.name}: no API key (set VITE_MAPTILER_KEY in .env.local). Using Blue Marble only.`); return null; }
  return { ...p, id, key };
}
