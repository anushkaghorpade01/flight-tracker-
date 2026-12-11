import * as THREE from 'three';
import { Game } from './game.js';
import { GameUI } from './ui.js';
import { GameFx } from './fx.js';
import { CFG } from '../gestures.js';

const D2R = Math.PI / 180;
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const _v = new THREE.Vector3(), _o = new THREE.Vector3(), _c = new THREE.Vector3(), _w = new THREE.Vector3();

/** localStorage-backed personal best; silently degrades to memory if storage is unavailable. */
export function makeStore(key = 'sky.game.best') {
  let mem = null;
  return {
    get() { try { return JSON.parse(localStorage.getItem(key)) ?? mem; } catch { return mem; } },
    set(v) { mem = v; try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* private mode: keep in memory */ } },
  };
}

/** Unit-vector centroid + max angular radius of a set of {lat,lng}. */
export function framing(points) {
  let x = 0, y = 0, z = 0;
  const u = points.map((p) => { const a = p.lat * D2R, b = p.lng * D2R, v = [Math.cos(a) * Math.cos(b), Math.cos(a) * Math.sin(b), Math.sin(a)]; x += v[0]; y += v[1]; z += v[2]; return v; });
  const n = Math.hypot(x, y, z);
  if (n < 1e-6) return { lat: points[0].lat, lng: points[0].lng, ang: Math.PI / 2 };          // antipodal pair: any centre works
  x /= n; y /= n; z /= n;
  let ang = 0; for (const v of u) ang = Math.max(ang, Math.acos(clamp(v[0] * x + v[1] * y + v[2] * z, -1, 1)));
  return { lat: Math.asin(z) / D2R, lng: Math.atan2(y, x) / D2R, ang };
}

/**
 * Connects the Game to the Earth in main.js. `env` gives access to the shared mutable state (view, T, S), the crosshair raycast,
 * the globe projection and the gesture controller; nothing here touches the tracker or the renderer's internals.
 */
export function bootGame(env) {
  const { view, T, S, gc, geoAt, geoName, geoIndex, zoomMax, summon, summoned, getProjectionCtx, params } = env;
  const base = import.meta.env.BASE_URL;

  /* -------- camera: programmatic fly-to, driven from the render loop (the hook's frame()) -------- */
  const cam = {
    anim: null, locked: false, frozen: null, wasLocked: false,
    crosshair: () => geoAt(S.x, S.y),
    lock(on) { this.locked = on; if (on) this.frozen = { zoom: S.zoom, size: S.size }; },
    cancel() { if (this.anim) { const r = this.anim.resolve; this.anim = null; r(); } },
    /** Frame the points (centre them under the crosshair, zoom so all fit). Resolves when finished (or cancelled). */
    frame(points, { ms = 2400, zoomOutFirst = false, minRadiusKm = 100 } = {}) {
      this.cancel();
      const f = framing(points), ang = Math.max(f.ang * 1.55, minRadiusKm / 6371, 0.004);
      const z1 = clamp(1 / Math.sin(Math.min(ang, Math.PI / 2)), 1, zoomMax);
      const z0 = S.zoom, lz0 = Math.log(z0), lz1 = Math.log(z1);
      const lat0 = view.lat, lng0 = view.lng, lat1 = f.lat * D2R, lng1 = -f.lng * D2R;
      let dl = lng1 - lng0; dl = ((((dl + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
      const dist = Math.hypot(lat1 - lat0, dl * Math.cos((lat0 + lat1) / 2));
      // pull back far enough to see the whole journey, then come in on the target
      const need = Math.log(1 / Math.max(Math.sin(clamp(dist * 0.9 + 0.02, 0.02, 1.5)), 0.02));
      const dip = Math.max(0, Math.min(lz0, lz1) - Math.max(0, need)) + (zoomOutFirst ? 0.35 : 0);
      this.locked = true; this.frozen = { zoom: z1, size: S.size };
      return new Promise((resolve) => { this.anim = { t0: null, ms, lat0, lng0, dl, lat1, lz0, lz1, dip: clamp(dip, 0, 5), resolve }; });
    },
    step(now) {
      const a = this.anim; if (!a) return;
      a.t0 ??= now;
      const k = clamp((now - a.t0) / a.ms, 0, 1), e = ease(k);
      view.lat = clamp(a.lat0 + (a.lat1 - a.lat0) * e, -1.48, 1.48); view.lng = a.lng0 + a.dl * e;
      const lz = a.lz0 + (a.lz1 - a.lz0) * e - a.dip * Math.sin(Math.PI * e);
      T.zoom = Math.exp(Math.max(0, lz));
      if (k >= 1) { this.anim = null; T.zoom = Math.exp(a.lz1); this.frozen = { zoom: T.zoom, size: S.size }; a.resolve(); }
    },
  };

  /* -------- local city search (GeoNames places already loaded for the map labels) -------- */
  function search(q) {
    q = (q || '').trim().toLowerCase(); const p = geoIndex.places; if (q.length < 2 || !p) return [];
    const hits = [];
    for (let i = 0; i < p.n.length; i++) {
      const name = p.n[i].toLowerCase(); const at = name.startsWith(q) ? 0 : name.includes(q) ? 1 : -1;
      if (at < 0) continue; hits.push({ i, at, pop: p.pop[i] });
    }
    hits.sort((a, b) => a.at - b.at || b.pop - a.pop);
    return hits.slice(0, 6).map((h) => { const pl = geoIndex.placeAt(h.i); return { name: pl.name, state: pl.state, country: pl.country, lat: pl.lat, lng: pl.lng }; });
  }

  let flightsP = null;
  const flights = {
    async findFlight(opts) {
      flightsP ??= (async () => {
        const [{ createFlightService }, airports] = await Promise.all([import('./flights/index.js'), fetch(`${base}data/airports.json`).then((r) => r.json()).catch(() => null)]);
        return createFlightService({ base, airports });
      })();
      return (await flightsP).findFlight({ ...opts, liveOnly: true, allowDemo: false });   // live aircraft only: no recorded or demo fallback
    },
  };

  const actions = {
    setMode: (m) => setMode(m),
    submit: () => game.submitNow(),
    next: () => game.next(),
    playAgain: () => game.playAgain(),
    retry: (o) => game.retry(o),
    search,
    pick: (it) => game.start({ lat: it.lat, lng: it.lng, label: [it.name, it.country].filter(Boolean).join(', ') }),
    useMyLocation(btn) {
      if (!navigator.geolocation) { ui.hint('This browser has no location service — search for a city instead.', 6000); return; }
      btn.disabled = true; ui.hint('Waiting for location permission…', 12000);
      navigator.geolocation.getCurrentPosition(
        (pos) => { btn.disabled = false; game.start({ lat: pos.coords.latitude, lng: pos.coords.longitude, label: 'your location' }); },
        (err) => { btn.disabled = false; ui.hint(err.code === 1 ? 'Location permission denied — search for a city instead.' : 'Could not get your location — search for a city instead.', 7000); },
        { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 });
    },
  };
  const ui = new GameUI(actions);
  const fx = new GameFx(ui.fx);
  const game = new Game({ flights, cam, ui, store: makeStore(), geoText: (lat, lng) => { try { return geoIndex.lookup(lat, lng, 300).text; } catch { return ''; } } });

  function setMode(m) {
    if (m === 'play') {
      if (game.active) return;
      if (!summoned()) summon({ viaMouse: true });            // the Earth must be on screen; an open palm would also have done this
      game.enter();
    } else game.exit();
    document.body.dataset.mode = m;
  }

  /* -------- projection of lat/lng (+ height above the surface) to screen, same maths as the map labels -------- */
  function project(earth, camera, toScreen, lat, lng, lift = 0) {
    const phi = lat * D2R, lam = lng * D2R, R = 100 * (1 + lift);
    _v.set(R * Math.cos(phi) * Math.sin(lam), R * Math.sin(phi), R * Math.cos(phi) * Math.cos(lam)).applyMatrix4(earth.matrixWorld);
    _w.set(100 * Math.cos(phi) * Math.sin(lam), 100 * Math.sin(phi), 100 * Math.cos(phi) * Math.cos(lam)).applyMatrix4(earth.matrixWorld);   // surface point under it
    earth.getWorldPosition(_o); camera.getWorldPosition(_c);
    const n = _w.clone().sub(_o);
    if (n.dot(_c.clone().sub(_w)) <= 0) return { ok: false, x: 0, y: 0 };               // far side
    _v.project(camera); if (_v.z > 1 || _v.z < -1) return { ok: false, x: 0, y: 0 };
    const s = toScreen(_v.x, _v.y); return { ok: true, x: s.x, y: s.y };
  }

  const hook = {
    get active() { return game.active; },
    get locked() { return game.active && (game.locked || cam.locked || !!cam.anim); },
    /** Called once per render frame before navigation is consumed. Returns true while manual navigation must be ignored. */
    frame(now) {
      if (!game.active) { if (cam.anim) cam.cancel(); cam.locked = false; return false; }
      const lockedNow = game.locked || cam.locked || !!cam.anim;
      if (lockedNow !== cam.wasLocked) { cam.wasLocked = lockedNow; gc.cancelAll?.(); }
      cam.step(now);
      if (lockedNow) { if (!cam.anim && cam.frozen) { T.zoom = cam.frozen.zoom; } T.size = S.size; }
      // gesture input for the game: right-hand thumbs-up, and whether tracking is reliable enough to keep a hold alive
      const i = gc.info[CFG.confirmSide];
      const trackOk = env.trackingReady() && !!i.seen && !i.uncertain && now - env.lastSeen() < 250;
      game.tick(now, { thumbs: trackOk && i.pose === 'thumbs', trackOk });
      ui.ringAt(S.x, S.y);
      return lockedNow;
    },
    draw(now, ctx) {
      if (!game.active) { fx.frame(now, { show: false }); return; }
      const { earth, camera, toScreen, x, y, Rwin } = ctx;
      earth.updateMatrixWorld(); camera.updateMatrixWorld();
      fx.frame(now, { show: true, fx: game.fx, project: (la, lo, lift) => project(earth, camera, toScreen, la, lo, lift), clip: { x, y, r: Rwin } });
    },
  };

  if (params.has('perf') || params.has('test')) window.__game = { game, cam, ui, hook, search, setMode, project };
  if (params.get('mode') === 'play') setTimeout(() => setMode('play'), 0);
  return hook;
}
