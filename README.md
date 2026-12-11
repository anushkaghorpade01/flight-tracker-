# Flight Game — local backup

Snapshot of the working gesture-controlled AR Earth + "Where is this plane going?" flight guessing game,
taken 2026-12-11 (copy of `../sky-game`). `node_modules` and `dist` are not included: they are regenerated below.
There was no git history and no real `.env` in the original (only `.env.example`), so none is included.

## Contents
- `src/` — app (Earth renderer, gestures, MediaPipe tracking, labels, `src/game/` flight game)
- `server/` — flight API (adsb.lol positions, adsbdb/VRS routes, validation, caching); mounted by Vite dev/preview
- `public/data/` — local datasets (places, admin-1, airports, recorded/demo flights; recorded + demo are not used by the game now)
- `scripts/`, `tools/`, `tests/`, `docs/FLIGHT_DATA.md` (sources, licences, limits)
- `.cache/` — downloaded route data (regenerable)
- `extras/test-scripts/` — gesture/browser simulation scripts used during development (they expect a dev server and Chrome;
  paths inside refer to the original project location and need adjusting)
- `extras/gestures.before-sizing.js` — older gesture controller kept for reference

## Install and run
Requires Node 20+ (developed on Node 25) and a webcam + Chrome for hand tracking.

```bash
cd flight-game-backup
npm install        # or: npm ci   (uses package-lock.json)
npm run dev        # http://localhost:5173  (flight API is served by the same process)
```
Open `http://localhost:5173/?renderer=tiled` (satellite imagery) and allow the camera. Use the Explore / Play toggle (bottom-left).
Play: pick a city, aim the crosshair, hold a right-hand thumbs-up for 1 s (or Submit / Space).

Other commands:
```bash
npm test                 # unit tests (flight data + game logic), no network
npm run build            # production build into dist/
npm run preview          # serve the build with the flight API
node server/index.mjs    # standalone server: ./dist + /api/flights (PORT env, default 8787)
node scripts/smoke-flights.mjs   # small live check against adsb.lol/adsbdb (uses a few of the ~500/day requests)
```

## Keys and privacy
No API key is needed. Optional keys, if ever added, belong in a local `.env` (see `.env.example`), are read by the server only
and must never be committed or shipped to the browser.
