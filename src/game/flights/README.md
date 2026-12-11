# src/game/flights

Pure ES modules (browser + node). Data licences and provider notes: `docs/FLIGHT_DATA.md`.

- `airports.js` - `loadAirports(json)`, `byIata`, `byIcao`, `nearest(lat,lng,n)`; `createAirportIndex(json)` for independent instances. Data: `public/data/airports.json` (OurAirports, public domain).
- `geo.js` - haversine, bearing, cross-track helpers.
- `index.js` - `createFlightService({ base, fetchImpl, airports })`.

```js
import { createFlightService, FlightError } from './flights/index.js';
const flights = createFlightService({ base: '' });
try {
  const { flight, mode, notice, radiusKm } = await flights.findFlight({
    lat, lng, exclude: seenIds, signal, allowDemo: false,
    onProgress: ({ radiusKm, message }) => showToast(message),
  });
  // mode: 'live' | 'recorded' | 'demo'; show `notice` to the player when not null
  // flight.origin / flight.destination are Airport objects; flight.routeCheck holds the validation metrics
} catch (e) {
  if (e instanceof FlightError) { /* e.code: no-flight | network | aborted | ratelimited | no-recorded */ }
}
```

Behaviour: live via `/api/flights/nearby` with radii `[60,120,200,350]` km (override with `radiiKm`), skipping ids in `exclude`;
on failure/none falls back to `data/recorded-flights.json` (nearest unseen to the player; the plane may be far away),
then to `data/demo-flights.json` only when `allowDemo: true` (kind `'demo'`, callsign `DEMO###`, synthetic).

Flight `id`s for live flights are stable per callsign + airframe + route + UTC day, so `exclude` keeps working across refetches.
Every flight carries `attribution` strings that must be shown somewhere in the UI (ODbL for adsb.lol positions).

Server: `server/flight-api.mjs` (mounted automatically by `npm run dev` / `npm run preview`; standalone `node server/index.mjs`).
