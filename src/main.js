import Globe from 'globe.gl';
import * as THREE from 'three';
import { GestureController, CFG } from './gestures.js';
import { resolveProvider } from './render/providers.js';
import { TiledEarth, PAD } from './render/tiled.js';
import { geoIndex } from './geo.js';
import { Labels } from './labels.js';
import { Geocoder } from './geocode.js';
import { Diag } from './diag.js';
import { Quality } from './quality.js';
import { HandTracker } from './tracker.js';

const BASE = import.meta.env.BASE_URL;
const $ = (id) => document.getElementById(id);
const video = $('video'), globeEl = $('globe'), notice = $('notice');
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const damp = (cur, tgt, rate, dt) => cur + (tgt - cur) * (1 - Math.exp(-rate * dt));
const ease = (t) => 1 - Math.pow(1 - t, 3);

/* ---------------------------------------------------------------- Renderer feature flag */
// legacy: static Blue Marble globe scaled/positioned in a full-screen canvas (original implementation, untouched)
// tiled : Globe.gl tile engine + camera-dolly zoom in an independently sized/positioned viewport
// Select with ?renderer=tiled|legacy or VITE_EARTH_RENDERER. Tiled silently falls back to legacy without a usable provider.
const params = new URLSearchParams(location.search);
const provider = resolveProvider();
const TILED = (params.get('renderer') ?? import.meta.env.VITE_EARTH_RENDERER ?? 'legacy') === 'tiled' && !!provider;
const ZOOM_MAX = TILED ? (+params.get('zmax') || 131072) : 24;                    // city-level detail needs thousands of x; verified in tiled mode
CFG.zoomMax = ZOOM_MAX;
if (TILED) CFG.depthGain = Math.log(8192) / Math.log(CFG.depthRange);   // keep the hand-depth feel when the cap is raised
if (TILED) globeEl.classList.add('tiled');
// Street-level portal: needs the tiled renderer (its zoom cap defines "maximum satellite zoom") and a provider. ?street=panoramax|mapillary
// DISABLED BY DEFAULT. With the flag off, none of it is initialised: the street modules are not even downloaded (dynamic import),
// so there is no viewer, no WebGL context, no imagery request, no listener and no background timer. Enable with ?streetview=on
// (plus ?street=panoramax|mapillary) or VITE_ENABLE_STREET_VIEW=true.
const STREET_FLAG = params.get('streetview') === 'on' || import.meta.env.VITE_ENABLE_STREET_VIEW === 'true';
let streetProvider = null, STREET = false;
if (STREET_FLAG && !TILED) console.warn('Street view needs ?renderer=tiled; disabled.');
const EARTH_GAIN = Math.log(8192) / Math.log(CFG.depthRange);

/* ---------------------------------------------------------------- Globe on a transparent canvas */
const globe = Globe({ rendererConfig: { alpha: true, antialias: true, premultipliedAlpha: true } })(globeEl)
  .backgroundColor('rgba(0,0,0,0)')
  .globeImageUrl(`${BASE}textures/earth-blue-marble.jpg`)
  .bumpImageUrl(`${BASE}textures/earth-topology.png`)
  .showAtmosphere(true)
  .atmosphereColor('#5aa9ff')
  .atmosphereAltitude(0.2)
  .showGraticules(false);
if (TILED) globe.globeTileEngineUrl((x, y, l) => provider.url(x, y, l, provider.key)).globeTileEngineMaxLevel(provider.maxLevel);

const renderer = globe.renderer();
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.setClearColor(0x000000, 0);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.15;

// time the WebGL submission (CPU side) for the debug overlay / profiling
// time the WebGL submission (CPU side) for the debug overlay / profiling. Every frame is drawn: skipping draws on a transparent
// WebGL canvas made the Earth vanish / flash, so GPU load is reduced via canvas cap, tile budget and navigation detail instead.
let skipped = 0;
{ const draw = renderer.render.bind(renderer); renderer.render = (sc, cam) => { const t0 = performance.now(); draw(sc, cam); perf.render += (performance.now() - t0 - perf.render) * 0.05; }; }
const mat = globe.globeMaterial();
mat.bumpScale = 9;
mat.specularMap = new THREE.TextureLoader().load(`${BASE}textures/earth-water.png`);
mat.specular = new THREE.Color('#121c28');
mat.shininess = 90;

// Fixed "room" light from the upper left, so the Earth keeps consistent shading as it moves
const sun = new THREE.DirectionalLight(0xffffff, 2.1);
sun.position.set(-250, 200, 400);
globe.lights([new THREE.AmbientLight(0xa9c0e6, 2.0), sun]);

// Static camera looking down -Z; Earth is positioned in screen space, so no orbit controls
const CAM_DIST = 500, FOV = 30, GLOBE_R = 100;
const camera = globe.camera();
camera.fov = FOV;
camera.position.set(0, 0, CAM_DIST);
camera.lookAt(0, 0, 0);
camera.near = 10; camera.far = 20000;                   // zoomed globe recedes behind the focal plane
camera.updateProjectionMatrix();
const controls = globe.controls();
controls.enabled = false;
controls.autoRotate = false;

// globe.gl adds its globe object to the scene a tick after init, so it is looked up lazily
let earth = null, glowMat = null, tiled = null;
const findEarth = () => {
  earth = globe.scene().children.find((c) => typeof c.globeImageUrl === 'function') ?? null;
  if (!earth) return;
  // The stock glow is additive, which writes color > alpha and gets clipped by a transparent canvas.
  // Blend it as proper premultiplied alpha instead so it composites over the camera feed.
  earth.traverse((o) => {
    if (o.material?.type === 'ShaderMaterial') {
      glowMat = o.material;
      Object.assign(o.material, {
        blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
        blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
        blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
        needsUpdate: true,
      });
    }
  });
  if (TILED && !tiled) {
    try {
      tiled = new TiledEarth({ globe, earth, renderer, camera, controls, globeEl, provider, globeR: GLOBE_R, camDist: CAM_DIST, attributionEl: $('attribution') });
    } catch (err) { console.warn('Tiled renderer unavailable, staying on the Blue Marble globe:', err); }
  }
};

/* ---------------------------------------------------------------- State */
const gc = new GestureController();
let street = null, mode = 'earth', trans = null, busy = false, savedZoom = 1, zs = 1;   // mode: earth | entering | street | exiting
if (STREET_FLAG && TILED) {
  Promise.all([import('./street/providers.js'), import('./street/street.js')]).then(([P, V]) => {
    streetProvider = P.resolveStreetProvider();
    if (!streetProvider) return;
    street = new V.StreetView({ el: $('street'), provider: streetProvider, attrEl: $('street-attr') });
    STREET = true;
    addEventListener('keydown', (e) => {                      // mouse/keyboard fallback for street view
      if (e.key === 'Enter' && street?.avail && mode === 'earth') enterStreet(street.avail.item);
      if (e.key === 'Escape' && mode === 'street') exitStreet();
    });
  });
}
// Handedness: one correction, in CFG.swapHandedness (gestures.js). ?handedness=swap or key H flips it (remembered): if the overlay's
// "corrected" label ever disagrees with the hand you raise, press H.
{ const stored = localStorage.getItem('sky.swapHandedness'); if (params.get('handedness')) CFG.swapHandedness = params.get('handedness') === 'swap'; else if (stored !== null) CFG.swapHandedness = stored === '1'; }
if (params.get('nav') === 'pinch' || params.get('nav') === 'palm') CFG.navMode = params.get('nav');
addEventListener('keydown', (e) => {
  if (e.key === 'h' || e.key === 'H') { CFG.swapHandedness = !CFG.swapHandedness; localStorage.setItem('sky.swapHandedness', CFG.swapHandedness ? '1' : '0'); gc.cancelAll?.(); }
  if (e.key === 'n' || e.key === 'N') { CFG.navMode = CFG.navMode === 'palm' ? 'pinch' : 'palm'; gc.cancelAll?.(); }
});
const T = gc.targets;                                  // T.zoom: geographic zoom target (zoom hand)
const SIZE = +params.get('size') || 1;                 // initial physical Earth size multiplier (left-hand two-finger up/down gesture changes it: T.size)
T.size = SIZE;
const S = { x: 0, y: 0, r: 80, zoom: 1, size: SIZE };  // drawn state: screen px (x,y), palm-derived radius px, zoom, size
const goal = { x: innerWidth / 2, y: innerHeight / 2, r: Math.min(innerWidth, innerHeight) * 0.18 };
const view = { lat: 0.35, lng: 0.5 };                  // independent latitude (tilt) and longitude (spin about the polar axis), radians
const LAT_MAX = (85 * Math.PI) / 180;
const NAV_GAIN = 1;                                    // surface travel per hand travel at the crosshair (1 = the surface sticks to the hand)
let p_ = 0;
// Hand results arrive at camera rate (<= 30 Hz) but render runs at display rate: pending hand motion is spread over frames
// (time constant 1/INTERP_RATE) so movement is continuous instead of stepping. Anything pending is dropped on release / fist.
const INTERP_RATE = 60, navRem = { x: 0, y: 0 }, moveRem = { x: 0, y: 0 };
let summonStart = null, summonK = 0, placeNow = false;
let handSeen = false, lastSeen = 0;
const perf = { tiled: 0, det: 0, render: 0, frame: 0, fps: 0, gc: 0, lat: 0, latMax: 0, labels: 0, geo: 0, long: 0, worst: 0 };
const LABELS_ON = !params.has('nolabels');
let lastHands = [];
const LOST_GRACE_MS = 150;                 // no hand result for this long => tracking lost: everything in flight stops

function summon({ viaMouse = false } = {}) {
  if (summonStart !== null || summonK >= 1) return;
  gc.summonNow();
  summonStart = performance.now();
  placeNow = true;
}

/* ---------------------------------------------------------------- Mapping: video landmarks -> screen px */
// The <video> is mirrored and `object-fit: cover`-cropped, so map accordingly.
function videoToScreen(nx, ny) {
  const vw = video.videoWidth || 16, vh = video.videoHeight || 9;
  const scale = Math.max(innerWidth / vw, innerHeight / vh);
  const dw = vw * scale, dh = vh * scale;
  return {
    x: (1 - nx) * dw + (innerWidth - dw) / 2,
    y: ny * dh + (innerHeight - dh) / 2,
    pxPerVideoHeight: dh,
  };
}

/* ---------------------------------------------------------------- Mouse fallback (no camera, or just for fun) */
const mouse = { down: false, x: 0, y: 0, dx: 0, dy: 0 };
const pts = new Map(); let pinchD = 0;
const pinchDist = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
globeEl.addEventListener('pointerdown', (e) => {
  summon({ viaMouse: true });
  globeEl.setPointerCapture(e.pointerId);
  pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2) { pinchD = pinchDist(); mouse.down = false; return; }   // two fingers: pinch zoom, no drag
  Object.assign(mouse, { down: true, x: e.clientX, y: e.clientY, dx: 0, dy: 0 });
});
globeEl.addEventListener('pointermove', (e) => {
  if (pts.has(e.pointerId)) pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size >= 2) { const d = pinchDist(); if (pinchD > 0 && d > 0) T.zoom = clamp(T.zoom * (d / pinchD), CFG.zoomMin, CFG.zoomMax); pinchD = d; return; }
  if (!mouse.down) return;
  mouse.dx += e.clientX - mouse.x; mouse.dy += e.clientY - mouse.y;
  mouse.x = e.clientX; mouse.y = e.clientY;
});
const endPtr = (e) => { pts.delete(e.pointerId); mouse.down = false; pinchD = 0; };
globeEl.addEventListener('pointerup', endPtr); globeEl.addEventListener('pointercancel', endPtr);
globeEl.addEventListener('dblclick', () => gc.unlock());
addEventListener('keydown', (e) => { if (e.key === 'u' || e.key === 'U') gc.unlock(); });
addEventListener('wheel', (e) => { summon({ viaMouse: true }); T.zoom = clamp(T.zoom * Math.exp(-e.deltaY * (TILED ? 0.003 : 0.002)), CFG.zoomMin, CFG.zoomMax); }, { passive: true });
addEventListener('keydown', (e) => { if (e.key === ' ') summon({ viaMouse: true }); });
const dbgEl = $('debug'), dbgCv = $('debug-canvas');
const dbgCtx = dbgCv.getContext('2d');
const setDebug = (on) => { dbgEl.hidden = !on; dbgCv.hidden = !on; if (!on) dbgCtx.clearRect(0, 0, dbgCv.width, dbgCv.height); };
addEventListener('keydown', (e) => { if (e.key === 'e' || e.key === 'E') { const s = diag.export(); console.log('diagnostics exported', s); } });
addEventListener('keydown', (e) => { if (e.key === 'd' || e.key === 'D') setDebug(dbgEl.hidden); });
addEventListener('resize', () => { if (!TILED) globe.width(innerWidth).height(innerHeight); });

/* ---------------------------------------------------------------- Hand tracking (local, in-browser) */
// Phones and tablets are touch only: no camera, hand tracking or gestures (?cv forces them on, for testing).
const NO_CV = !params.has('cv') && typeof matchMedia === 'function' && matchMedia('(pointer: coarse) and (hover: none)').matches;
if (NO_CV) document.body.classList.add('no-cv');
let tracking = NO_CV ? 'off' : 'loading';
let gameHook = null;                       // set once the (lazily loaded) game module is ready; null = pure Explore
const diag = new Diag();
window.__diag = diag;       // __diag.export() downloads the session recording; also press E
const prevInfo = { Left: {}, Right: {} };
const PINCHLOG = params.has('debug') || params.has('perf'), pinchLog = [];
if (PINCHLOG) window.__pinchLog = pinchLog;   // last ~30 s of per-result pinch measurements: copy(JSON.stringify(__pinchLog))
// Detection is decoupled from rendering. Results arrive from the inference worker carrying their capture time; the render
// loop only reads the controller's latest state, so a slow inference can never stall the Earth.
const tracker = new HandTracker({
  video, base: BASE, useWorker: params.get('worker') !== 'off', delegate: (params.get('delegate') ?? 'GPU').toUpperCase(),
  onResult: ({ hands, t }) => {
    diag.record(t, hands); diag.result(performance.now() - t); if (!diag.meta.camera) diag.setMeta({ aspect: video.videoWidth / video.videoHeight, camera: tracker.stats.camSettings, tracking: `${tracker.stats.mode}/${tracker.stats.delegate}`, street: STREET_FLAG });
    if (video.videoWidth) gc.aspect = video.videoWidth / video.videoHeight;
    if (!hands.length) { lastHands = []; return; }
    lastSeen = t; lastHands = hands;
    const c0 = performance.now();
    gc.update(hands, t);
    for (const sd of ['Left', 'Right']) {                                   // gesture recognition failures, for the session recording
      const i = gc.info[sd], p = prevInfo[sd];
      if (i.seen && i.uncertain && !p.uncertain) diag.fail('hand-uncertain', `${sd} mp ${i.raw} ${i.score.toFixed(2)}`);
      if (i.paused && !p.paused) diag.fail('pinch-paused', `${sd} ${i.why}`);
      if (p.pinch && !i.pinch && !i.paused && i.seen) diag.event('pinch-ended', `${sd} ${i.pose} contact ${i.contact.toFixed(2)} idxOut ${i.indexOut.toFixed(2)} ${i.why}`);
      if (i.seen && !i.pinch && i.pose === 'palm' && i.why.startsWith('index curled')) diag.fail('pinch-rejected-fist-like', `${sd} idxOut ${i.indexOut.toFixed(2)}`);
      if (i.seen && !i.pinch && i.contact > CFG.pinchEnter && i.contact < CFG.pinchExit && i.pose !== 'fist') diag.event('pinch-near-miss', `${sd} contact ${i.contact.toFixed(2)}`);
      prevInfo[sd] = { uncertain: i.uncertain, paused: i.paused, pinch: i.pinch };
    }
    if (PINCHLOG) for (const sd of ['Left', 'Right']) { const i = gc.info[sd]; if (i.seen) { pinchLog.push({ t: Math.round(t), sd, pose: i.pose, pinch: i.pinch, paused: i.paused, contact: +i.contact.toFixed(3), idxOut: +i.indexOut.toFixed(3), score: +i.score.toFixed(2), why: i.why }); if (pinchLog.length > 900) pinchLog.shift(); } }
    perf.det += (performance.now() - c0 - perf.det) * 0.05;      // gesture-controller CPU per result (ms)
  },
});
(NO_CV ? Promise.resolve().then(() => { tracking = 'off'; summon({ viaMouse: true }); }) : tracker.start().then(() => { tracking = 'ready'; })).catch((err) => {
  console.warn('Hand tracking unavailable:', err);
  tracking = 'failed';
  notice.textContent = 'Camera unavailable · click to summon Earth';
  notice.hidden = false;
});

/* ---------------------------------------------------------------- Geographic pointer (crosshair at the window centre) */
const labels = new Labels($('labels'), GLOBE_R);
const geocoder = new Geocoder({ enabled: params.get('geocode') !== 'off' });
if (LABELS_ON) geoIndex.load();
const crossEl = $('crosshair'), geoEl = $('geo'), indEl = $('street-ind'), streetEl = $('street');
const geo = { cur: null, name: '', last: 0, key: '' };
const _ray = new THREE.Raycaster(), _sph = new THREE.Sphere(), _hit = new THREE.Vector3(), _ndc = new THREE.Vector2(), _c = new THREE.Vector3();
/** Lat/lng of the surface point under screen pixel (px,py), by casting a ray from the camera onto the globe sphere. */
function geoAt(px, py) {
  camera.updateMatrixWorld(); earth.updateMatrixWorld(true);
  _ndc.set(tiled ? 0 : (px / innerWidth) * 2 - 1, tiled ? 0 : -(py / innerHeight) * 2 + 1);   // tiled: the viewport centre
  _ray.setFromCamera(_ndc, camera);
  _sph.set(earth.getWorldPosition(_c), GLOBE_R * earth.scale.x);
  if (!_ray.ray.intersectSphere(_sph, _hit)) return null;
  earth.worldToLocal(_hit);                                   // undo position, rotation and scale
  const r = _hit.length();
  const lng = (Math.atan2(_hit.x, _hit.z) * 180) / Math.PI;
  return { lat: (Math.asin(clamp(_hit.y / r, -1, 1)) * 180) / Math.PI, lng };
}
const fmtDeg = (v, pos, neg, dp) => `${Math.abs(v).toFixed(dp)}° ${v >= 0 ? pos : neg}`;
function updatePointer(now, grow, p = 0) {
  const vis = clamp(summonK * 1.6, 0, 1) * (grow >= 0.99 ? 1 : 0.5) * (1 - p);
  crossEl.style.opacity = String(vis);
  crossEl.style.transform = `translate(${S.x}px, ${S.y}px)`;
  indEl.style.transform = `translate(${S.x}px, ${S.y - 46}px) translateX(-50%)`;            // fixed to the window centre; never follows a hand
  if (now - geo.last < 100) return;
  geo.last = now;
  geo.cur = geoAt(S.x, S.y);
  if (!geo.cur) return;
  // street availability near the crosshair: only when the screen is near building scale, and only in satellite mode
  if (street && mode === 'earth' && tiled && tiled.stats.wanted >= 14) {
    street.probe(geo.cur.lat, geo.cur.lng, 6371000 / S.zoom, now);
    const a = street.avail;
    const it = a ? `${a.pano ? '◉ 360° street view' : '▣ street photo'}${S.zoom >= CFG.zoomMax * 0.98 ? '\npinch in again to enter' : ''}` : '';
    if (it !== indEl.textContent) indEl.textContent = it;
    indEl.style.opacity = a ? '1' : '0';
  } else { if (street && mode === 'earth') street.avail = null; indEl.style.opacity = '0'; }
  const dp = S.zoom > 3000 ? 6 : S.zoom > 300 ? 5 : S.zoom > 30 ? 4 : 3;
  // Most specific reliable name (India -> Maharashtra, India -> Pune, Maharashtra -> Baner, Pune). The lookup only runs
  // when the crosshair has moved a meaningful fraction of the visible area (or the data finished loading), and is
  // cached by position cell + zoom tier: no geographic work happens on a stationary frame.
  const radiusKm = 6371 / S.zoom, cell = Math.max(0.0005, radiusKm / 6371 * 57.3 / 40);
  const key = `${Math.round(geo.cur.lat / cell)}|${Math.round(geo.cur.lng / cell)}|${Math.round(Math.log2(radiusKm) * 4)}|${geoIndex.ready.countries}${geoIndex.ready.admin}${geoIndex.ready.places}`;
  if (key !== geo.key) {
    geo.key = key;
    const g0 = performance.now();
    const r = geoIndex.lookup(geo.cur.lat, geo.cur.lng, radiusKm);
    perf.geo += (performance.now() - g0 - perf.geo) * 0.2;
    geo.full = [r.place, r.state, r.country].filter(Boolean).join(', ');
    geo.name = r.text || (geoIndex.ready.countries && geoIndex.ready.admin && geoIndex.ready.places ? '' : 'loading places…');
  }
  // neighbourhood level (visible radius < 25 km): Nominatim, after the crosshair dwells (debounced + cached)
  geocoder.poke(geo.cur.lat, geo.cur.lng, now, radiusKm < 25 && mode === 'earth' && S.zoom > 1);
  const det = radiusKm < 25 ? geocoder.get(geo.cur.lat, geo.cur.lng) : null;
  let shown = gameHook?.active && geo.full ? geo.full : geo.name;
  if (det?.local) { const parent = det.parent && det.parent !== det.local ? det.parent : geo.name.split(', ')[0]; shown = parent && parent !== det.local ? `${det.local}, ${parent}` : det.local; }
  const txt = `${fmtDeg(geo.cur.lat, 'N', 'S', dp)}, ${fmtDeg(geo.cur.lng, 'E', 'W', dp)}${shown ? '\n' + shown : ''}`;
  if (txt !== geo.txt) { geo.txt = txt; geoEl.textContent = txt; }
}

/* ---------------------------------------------------------------- Debug overlay (toggle: D) */
const HAND_LINKS = [[0,1],[1,2],[2,3],[3,4],[0,5],[5,6],[6,7],[7,8],[5,9],[9,10],[10,11],[11,12],[9,13],[13,14],[14,15],[15,16],[13,17],[17,18],[18,19],[19,20],[0,17]];
let lastDbg = 0;
function drawDebug(now, R0) {
  const dpr = devicePixelRatio || 1;
  if (dbgCv.width !== Math.round(innerWidth * dpr) || dbgCv.height !== Math.round(innerHeight * dpr)) {
    dbgCv.width = Math.round(innerWidth * dpr); dbgCv.height = Math.round(innerHeight * dpr);
  }
  const c = dbgCtx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, innerWidth, innerHeight);
  // hand landmarks (mirroring + cover-crop handled by videoToScreen)
  for (const h of lastHands) {
    const pts = h.landmarks.map((p) => videoToScreen(p.x, p.y));
    c.strokeStyle = 'rgba(120,220,255,.85)'; c.lineWidth = 2; c.beginPath();
    for (const [i, j] of HAND_LINKS) { c.moveTo(pts[i].x, pts[i].y); c.lineTo(pts[j].x, pts[j].y); }
    c.stroke();
    c.fillStyle = '#fff';
    for (const p of pts) { c.beginPath(); c.arc(p.x, p.y, 2.5, 0, 7); c.fill(); }
  }
  // pointer: label hands by anatomical side
  for (const h of lastHands) {
    const full = gc.sideByHand.get(h), side = full ? full[0] : '?';           // corrected + tracked identity, decided once in the controller
    const w = videoToScreen(h.landmarks[0].x, h.landmarks[0].y);
    const inf = full ? gc.info[full] : null;
    c.fillStyle = inf?.engaged ? '#7dff9a' : '#fff'; c.font = '12px ui-monospace, monospace';
    c.fillText(`${full ?? '?'}${inf?.uncertain ? '?' : ''} (mp ${h.label}) ${inf?.pose ?? ''}${inf?.engaged ? ' ENGAGED' : ''}${inf?.paused ? ' (paused)' : ''}`, w.x + 8, w.y + 16);
  }
  if (now - lastDbg < 100) return;
  lastDbg = now;
  const deg = (r) => ((r * 180) / Math.PI).toFixed(0);
  const H = (side) => {
    const i = gc.info[side];
    if (!i.seen) return `${side.padEnd(5)} not detected`;
    const nav = i.paused ? 'PAUSED' : i.active ? `ACTIVE${i.axis ? ' axis ' + i.axis : ''}` : i.pinch ? 'settling' : 'idle';
    return `${side.padEnd(5)} ${i.uncertain ? 'UNCERTAIN (paused)' : 'detected'}  MP raw ${i.raw} ${i.score.toFixed(2)} -> corrected ${side} via ${i.via} (chirality ${i.geo}${i.conflict ? ', CONFLICT' : ''}) | gesture ${i.mode ?? i.pose} | pinch ${i.pinch ? 'YES' : 'no '} dist ${i.contact.toFixed(2)} (in<${CFG.pinchEnter} out>${CFG.pinchExit}) idx-out ${i.indexOut.toFixed(2)} | fist ${i.pose === 'fist' ? 'YES' : 'no '} | nav ${nav}${i.why ? '  | ' + i.why : ''}`;
  };
  const R = gc.info[CFG.navSide], L = gc.info[CFG.zoomSide], g = geo.cur;
  dbgEl.textContent = [
    `state      ${gc.state}  (${gc.interaction})   nav mode ${CFG.navMode} (N)   handedness ${CFG.swapHandedness ? 'SWAPPED' : 'as MediaPipe'} (H)`,
    H(CFG.navSide), H(CFG.zoomSide),
    `nav (${CFG.navSide}) displace ${(R.dx * 100).toFixed(1)} , ${(R.dy * 100).toFixed(1)} (% of video height)  axis ${R.axis ?? '-'}`,
    `zoom (${CFG.zoomSide}) depth x${L.depth.toFixed(2)} of baseline (<1 closer)  palm scale ${(L.scale * 100).toFixed(1)}% vh  facing ${(L.fore * 100).toFixed(0)}%`,
    `lat / lng  ${g ? `${g.lat.toFixed(5)} / ${g.lng.toFixed(5)}` : '-'}   zoom ${S.zoom.toFixed(2)}x (target ${T.zoom.toFixed(2)}x)`,
    `place      ${geo.name || '-'}`,
    `tracking   ${tracker.stats.mode}/${tracker.stats.delegate}  camera ${tracker.stats.camHz.toFixed(0)} Hz  hands ${tracker.stats.trackHz.toFixed(0)} Hz  infer ${tracker.stats.inferMs.toFixed(1)} ms  capture->result ${tracker.stats.e2eMs.toFixed(0)} ms  dropped ${tracker.stats.dropped}`,
    `render     ${perf.fps.toFixed(0)} fps (canvas cap ${tiled?.maxBacking ?? '-'} px, tile budget ${tiled?.maxMeshes ?? '-'})  loop ${perf.frame.toFixed(1)} ms (draw ${perf.render.toFixed(1)}, tiles ${perf.tiled.toFixed(1)}, labels ${perf.labels.toFixed(1)}, geo ${perf.geo.toFixed(1)}, gesture ${perf.det.toFixed(2)})  worst ${perf.worst.toFixed(0)} ms  long frames ${perf.long}`,
    `quality    level ${quality?.level ?? '-'}  baseline ${quality?.baseHz.toFixed(0) ?? '-'} Hz (infer ${quality?.baseInfer.toFixed(0) ?? '-'} ms)  now ${((quality?.ratio ?? 1) * 100).toFixed(0)}%  detail ${((quality?.detail ?? 1) * 100).toFixed(0)}%  changes ${quality?.changes ?? 0}`,
    `latency    gesture->render ${perf.lat.toFixed(0)} ms (max ${perf.latMax.toFixed(0)})   labels ${labels.shown} shown, radius ${labels.radiusKm.toFixed(0)} km`,
    ...(street ? [`street     ${mode}  ${streetProvider.name}  avail ${street.avail ? `${street.avail.pano ? '360' : 'photo'} ${street.avail.dist.toFixed(0)} m` : 'none'}  requests ${street.requests}${street.loading ? ' (loading)' : ''}${street.error ? '  ERR ' + street.error : ''}`, ...(street.item ? [`view       bearing ${street.bearing.toFixed(0)} pitch ${street.pitch.toFixed(0)} zoom ${zs.toFixed(2)}x  ${street.item.pano ? '360 pano' : `photo fov ${street.item.fov ?? '?'}`}  ${street.item.date?.slice(0, 10) ?? ''}`] : [])] : []),
    `renderer   ${TILED ? `tiled (${provider.name})` : 'legacy blue marble'}`,
    ...(tiled ? (() => {
      const k = tiled.stats, atZoomCap = T.zoom >= ZOOM_MAX * 0.999, atProv = k.wanted > k.maxLevel;
      const limit = atProv ? `PROVIDER MAX LEVEL (screen wants ${k.wanted.toFixed(1)}, ${k.upscale.toFixed(1)}x digital enlargement)` : atZoomCap ? `ZOOM CAP ${ZOOM_MAX}x (tiles could go finer)` : 'none';
      return [`zoom       ${S.zoom.toFixed(1)}x of max ${ZOOM_MAX}x`, `tile level ${k.on ? k.level : '- (blue marble)'} / provider max ${k.maxLevel}   wanted ${k.wanted.toFixed(1)}`,
        `resolution screen ${k.screenM.toFixed(2)} m/px   tile data ${k.tileM.toFixed(2)} m/px   upscale ${k.upscale.toFixed(1)}x`, `limit      ${limit}`,
        `tiles      meshes ${k.tiles}  flushes ${k.flushes}`];
    })() : []),
    `earth      ${Math.round(S.x)}, ${Math.round(S.y)} px  radius ${Math.round(R0)} px  size x${S.size.toFixed(2)}`,
  ].join('\n');
}

/* ---------------------------------------------------------------- Satellite <-> street transition */
const TRANS_MS = 900;
async function enterStreet(item) {
  if (!street || mode !== 'earth' || busy) return;
  busy = true;
  const bearing = item.heading;
  const ok = await street.open(item, bearing);                // the photo must be ready before the portal opens
  busy = false;
  if (!ok || mode !== 'earth') return;
  savedZoom = T.zoom;
  CFG.zoomMin = 1; CFG.zoomMax = 8; CFG.depthGain = Math.log(8) / Math.log(CFG.depthRange);
  T.zoom = zs = 1;
  mode = 'entering'; trans = { t0: performance.now(), dir: 1 };
  streetEl.style.pointerEvents = 'auto';
}
function exitStreet() {
  if (mode !== 'street') return;
  CFG.zoomMin = 1; CFG.depthGain = EARTH_GAIN;
  T.zoom = savedZoom;                                          // back to the same satellite view
  globe.resumeAnimation();
  mode = 'exiting'; trans = { t0: performance.now(), dir: -1 };
  streetEl.style.pointerEvents = 'none';
}

/* ---------------------------------------------------------------- Frame loop */
/** Gesture -> render latency: from the camera frame's capture time to the render frame that applies its motion. */
function markLat(n) { if (gc.inputT) { const l = n - gc.inputT; perf.lat += (l - perf.lat) * 0.1; perf.latMax = Math.max(perf.latMax * 0.998, l); } }
const PROFILE = params.has('perf');
if (PROFILE) window.__dbg = () => ({ camera, earth, renderer, tiled, globe, THREE, street, gc, enterStreet, exitStreet, geoIndex, labels, tracker, perf, S, T, view, goal, quality: () => quality, inject: (hands) => { lastSeen = performance.now(); lastHands = hands; gc.update(hands, lastSeen); } });
let lastPerf = 0, lastHealth = 0, healthShown = false, quality = null, navMoving = false;
let prev = performance.now(), prevFrame = performance.now();
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - prev) / 1000, 0.1);
  prevFrame = prev; prev = now;
  perf.fps += (1000 / Math.max(1, now - prevFrame) - perf.fps) * 0.1;
  if (tiled && !quality && params.get('quality') === 'legacy') tiled.maxBacking = 2560;   // pre-optimisation behaviour, for A/B measurements
  if (tiled && !quality) quality = new Quality({ tiled, tracker, enabled: !params.has('noadapt') && params.get('quality') !== 'legacy' });
  if (quality) quality.update(now, dt, { idle: summonK < 0.05, moving: navMoving });
  if (tracking === 'ready' && now - lastHealth > 1000) {                // visible warning: slow tracking is the usual cause of "laggy / misses movement"
    lastHealth = now; const st = tracker.stats, slow = now > 8000 && (quality?.baseDone ? st.trackHz < 0.7 * quality.baseHz && !!gc.handVisible === false ? false : st.trackHz < 0.7 * quality.baseHz : st.trackHz < 10);
    if (slow) { notice.textContent = `Hand tracking is slow: ${st.trackHz.toFixed(0)} Hz, ${st.inferMs.toFixed(0)} ms/frame (${st.mode}/${st.delegate}). Press D for details, E to export diagnostics.`; notice.hidden = false; healthShown = true; }
    else if (healthShown) { notice.hidden = true; healthShown = false; }
  }
  diag.tick(now, () => ({
    handsTracked: gc.handVisible ? 1 : 0, camHz: +tracker.stats.camHz.toFixed(1), trackHz: +tracker.stats.trackHz.toFixed(1), inferMs: +tracker.stats.inferMs.toFixed(1), bitmapMs: +tracker.stats.bitmapMs.toFixed(1), e2eMs: +tracker.stats.e2eMs.toFixed(0), dropped: tracker.stats.dropped, lastResultAt: tracker.lastResultAt,
    visible: document.visibilityState === 'visible' ? 1 : 0, focused: document.hasFocus() ? 1 : 0, gameState: gameHook?.active ? 1 : 0,
    fps: +perf.fps.toFixed(1), tiles: tiled?.stats.tiles ?? 0, tileLevel: tiled?.stats.level ?? 0, tileBudget: tiled?.maxMeshes ?? 0, canvasPx: renderer.domElement.width + 'x' + renderer.domElement.height, canvasCap: tiled?.maxBacking ?? 0,
    qualityLevel: quality?.level ?? -1, qualityDetail: +(quality?.detail ?? 1).toFixed(2), qualityChanges: quality?.changes ?? 0, qualityReverted: quality?.reverted ?? 0, gesture: gc.state, size: +S.size.toFixed(2), zoom: +S.zoom.toFixed(1), moving: navMoving ? 1 : 0, loopMs: +perf.frame.toFixed(1),
  }));
  if (summonK >= 1) { const gap = now - prevFrame; diag.frame(gap); if (gap > 25) perf.long++; perf.worst = Math.max(perf.worst * 0.995, gap); }
  const loopStart = performance.now();
  if (!earth) { findEarth(); if (!earth) return; earth.visible = false; }

  // 1. tracking loss (detection itself runs in detectLoop): the controller stops everything in flight
  if (tracking === 'ready' && gc.handVisible && now - lastSeen > LOST_GRACE_MS) {
    gc.lost(); lastHands = [];
  }
  if (gc.summoned && summonStart === null && summonK < 1) { summonStart = now; placeNow = true; }
  if (summonK >= 1) gc.settle();                           // summon finished: the Earth now stays put

  // 2. screen placement. The Earth follows the open palm only while it is being summoned; after that its position
  // and size are fixed for this prototype.
  const a = gc.anchor;
  const dh = videoToScreen(0, 0).pxPerVideoHeight;
  if (!handSeen) {                                         // mouse-only default: middle of the screen
    goal.r = Math.min(innerWidth, innerHeight) * (NO_CV ? 0.3 : 0.18); goal.x = innerWidth / 2; goal.y = innerHeight / 2;
  }
  if (gc.following && a.valid && summonK < 1) {
    const p = videoToScreen(a.x, a.y);
    const palmPx = a.size * p.pxPerVideoHeight;
    goal.r = palmPx * 0.72;                                // ~hand-sized ball
    goal.x = p.x;
    goal.y = p.y - (goal.r * SIZE + palmPx * 0.25);        // hover just above the palm
    handSeen = true;
  }
  // Fist: cancel everything in flight (the controller already dropped pending navigation) and freeze zoom
  const inStreet = mode === 'street' || mode === 'entering';        // gesture zoom/look drive the street view
  if (gc.consumeLock()) { navRem.x = navRem.y = moveRem.x = moveRem.y = 0; goal.x = S.x; goal.y = S.y; goal.r = S.r; T.zoom = inStreet ? zs : S.zoom; T.size = S.size; mouse.dx = mouse.dy = 0; }
  if (placeNow) { Object.assign(S, { x: goal.x, y: goal.y, r: goal.r, zoom: T.zoom }); placeNow = false; }
  const GL = gameHook ? gameHook.frame(now) : false;      // game mode: camera animation, input lock, thumbs-up holds (no-op in Explore)

  // Reposition (nav-hand index+middle): the hand's relative displacement moves the Earth 1:1 with no extra easing; the
  // window, crosshair and labels all derive from S.x/S.y, so they travel with it. The hand signal is already filtered.
  const mv = gc.consumeMove(), dh0 = videoToScreen(0, 0).pxPerVideoHeight;
  if (mv.dx || mv.dy) { handSeen = true; moveRem.x += mv.dx * dh0; moveRem.y += mv.dy * dh0; markLat(now); }
  if (!gc.info[CFG.navSide].mode || GL) { moveRem.x = moveRem.y = 0; }                // released / locked: nothing left to apply
  { const k = 1 - Math.exp(-INTERP_RATE * dt), R = S.r * S.size * 0.35;     // hand updates arrive at camera rate; spread them over render frames
    const ax = moveRem.x * k, ay = moveRem.y * k; moveRem.x -= ax; moveRem.y -= ay;
    if (ax || ay) { goal.x = clamp(goal.x + ax, R, innerWidth - R); goal.y = clamp(goal.y + ay, R, innerHeight - R); S.x = goal.x; S.y = goal.y; } }
  S.x = damp(S.x, goal.x, 40, dt);
  S.y = damp(S.y, goal.y, 40, dt);
  S.r = damp(S.r, goal.r, 6, dt);
  S.size = damp(S.size, T.size, 16, dt);                                  // physical size: window diameter only
  if (inStreet) zs = Math.exp(damp(Math.log(zs), Math.log(T.zoom), 24, dt));
  else S.zoom = Math.exp(damp(Math.log(S.zoom), Math.log(T.zoom), 24, dt));   // log-space: even feel from planet to city
  // "maximum satellite zoom" = where the imagery provider runs out of detail (never beyond the render-precision cap)
  if (STREET && tiled && mode === 'earth') CFG.zoomMax = Math.min(ZOOM_MAX, tiled.zoomForLevel(provider.maxLevel + 0.3));
  gc.ctx.mode = inStreet ? 'street' : 'earth'; gc.ctx.canEnter = STREET && mode === 'earth' && !!street?.avail;
  const edge = gc.consumeEdge();                                       // a fresh pinch begun at a zoom limit, pushed past it
  if (edge === 'in' && street?.avail) enterStreet(street.avail.item);
  else if (edge === 'out' && mode === 'street') exitStreet();

  // 2b. navigation: nav-hand pinch drag (or mouse drag). The surface follows the hand 1:1 at the crosshair, so the
  // same hand travel moves a fixed number of screen pixels at every zoom (angle = px / (px per radian = R0 * zoom)).
  const R0 = S.r * S.size;                                 // on-screen radius at zoom 1
  const nav = gc.consumeNav();
  if (nav.dx || nav.dy) markLat(now);
  navMoving = !!(nav.dx || nav.dy || mv.dx || mv.dy || Math.abs(Math.log(T.zoom / S.zoom)) > 0.01 || gc.info.Right.engaged || gc.info.Left.engaged);
  navRem.x += nav.dx * dh * NAV_GAIN; navRem.y += nav.dy * dh * NAV_GAIN;
  if (mouse.down) { navRem.x += mouse.dx; navRem.y += mouse.dy; mouse.dx = mouse.dy = 0; }
  if (GL || (!gc.info[CFG.navSide].engaged && !mouse.down)) { navRem.x = navRem.y = 0; mouse.dx = mouse.dy = 0; }   // pinch released / fist: stop at once, drop what is left
  const kn = 1 - Math.exp(-INTERP_RATE * dt);
  let px = navRem.x * kn, py = navRem.y * kn; navRem.x -= px; navRem.y -= py;
  if (mode === 'street') { if (px || py) street.look(px, py); }          // nav hand: look around (1:1 grab)
  else if (px || py) {
    const pxPerRad = R0 * S.zoom;
    // hand right -> surface right -> longitude of the crosshair decreases (west); hand down -> north comes into view.
    // A yaw step moves the crosshair's surface by R*cos(lat), so divide by cos(lat) (clamped near the poles).
    view.lng += px / (pxPerRad * Math.max(Math.cos(view.lat), 0.15));
    view.lat = clamp(view.lat + py / pxPerRad, -LAT_MAX, LAT_MAX);   // never past the poles: north stays up
  }

  if (!dbgEl.hidden) drawDebug(now, R0);

  // 3. summon animation: scale up + fade in
  if (summonStart !== null) {
    const k = Math.min(1, (now - summonStart) / 1300);
    summonK = ease(k);
    if (k >= 1) summonStart = null;
    earth.visible = true;
  }
  // street transition progress p: 0 = satellite, 1 = street (the portal opens inside the same circular window)
  let p = mode === 'street' ? 1 : mode === 'earth' ? 0 : p_;
  if (trans) {
    const k = clamp((now - trans.t0) / TRANS_MS, 0, 1), e = ease(k);
    p = p_ = trans.dir > 0 ? e : 1 - e;
    if (k >= 1) {
      trans = null;
      if (mode === 'entering') { mode = 'street'; globe.pauseAnimation(); } else { mode = 'earth'; street.close(); }
    }
  }
  globeEl.style.opacity = String(clamp(summonK * 1.6, 0, 1) * (1 - p));
  { const inner = renderer.domElement.parentElement; if (inner && TILED) inner.style.transform = p > 0 ? `scale(${1 + 1.5 * p})` : ''; }   // dive into the surface

  // 4. apply
  const grow = 0.35 + 0.65 * summonK;
  earth.rotation.set(view.lat, view.lng, 0, 'XYZ');   // upright: no roll, ever
  { const hide = mode === 'street' || mode === 'entering'; if (hide) $('attribution').style.opacity = '0'; $('data-attr').style.opacity = hide ? '0' : ''; }
  if (street && (p > 0 || street.item)) street.update({ x: S.x, y: S.y, R: R0 * grow, opacity: p, scale: 1.2 - 0.2 * p, fovBoost: 1 + (1 - p) * 0.9, zoom: zs });
  if (tiled && mode !== 'street') {
    const tu0 = performance.now();
    tiled.update(now, { x: S.x, y: S.y, R0, grow, zoom: S.zoom, detail: quality ? quality.detail : 1, moving: navMoving, opacity: globeEl.style.opacity ? +globeEl.style.opacity : 0 });
    perf.tiled += (performance.now() - tu0 - perf.tiled) * 0.05;
    if (glowMat) glowMat.uniforms.hollowRadius.value = GLOBE_R;
  } else if (!tiled) {
  // legacy: screen px -> world units on the plane through the globe's center
  const H = 2 * CAM_DIST * Math.tan((FOV * Math.PI) / 360);   // world height visible at that plane
  const worldPerPx = H / innerHeight;
  earth.position.set((S.x - innerWidth / 2) * worldPerPx, -(S.y - innerHeight / 2) * worldPerPx, 0);
  const scale = ((R0 * S.zoom) * worldPerPx / GLOBE_R) * grow;
  earth.scale.setScalar(Math.max(scale, 1e-4));
  // Keep the facing point at the same depth while magnified (otherwise a big sphere would swallow the camera)
  earth.position.z = (R0 * grow - R0 * grow * S.zoom) * worldPerPx;
  // Geographic zoom magnifies the surface inside a fixed circular window (the Earth's un-zoomed footprint)
  if (S.zoom > 1.002) {
    const rm = R0 * grow * 1.25;
    const m = `radial-gradient(circle at ${S.x}px ${S.y}px, #000 ${rm * 0.95}px, transparent ${rm}px)`;
    globeEl.style.maskImage = globeEl.style.webkitMaskImage = m;
  } else globeEl.style.maskImage = globeEl.style.webkitMaskImage = 'none';
  // The glow shader hollows out a fixed world-space radius; keep it matched to the scaled globe
  if (glowMat) glowMat.uniforms.hollowRadius.value = GLOBE_R * earth.scale.x;
  }
  if (LABELS_ON && earth) {
    const l0 = performance.now(), Rwin = R0 * grow * (TILED ? 1 : 1.15);
    labels.frame(now, {
      on: summonK > 0.7 && mode !== 'street', alpha: clamp((summonK - 0.7) / 0.3, 0, 1) * (1 - p),
      x: S.x, y: S.y, Rwin, R0: R0 * grow, zoom: S.zoom, center: { lat: (view.lat * 180) / Math.PI, lng: (-view.lng * 180) / Math.PI },
      camera, earth, toScreen: TILED ? (nx, ny) => ({ x: S.x + nx * PAD * R0 * grow, y: S.y - ny * PAD * R0 * grow }) : (nx, ny) => ({ x: ((nx + 1) / 2) * innerWidth, y: ((1 - ny) / 2) * innerHeight }),
    });
    perf.labels += (performance.now() - l0 - perf.labels) * 0.05;
  }
  if (gameHook) gameHook.draw(now, { earth, camera, x: S.x, y: S.y, Rwin: R0 * grow * (TILED ? 1 : 1.15), toScreen: TILED ? (nx, ny) => ({ x: S.x + nx * PAD * R0 * grow, y: S.y - ny * PAD * R0 * grow }) : (nx, ny) => ({ x: ((nx + 1) / 2) * innerWidth, y: ((1 - ny) / 2) * innerHeight }) });
  updatePointer(now, grow, p);
  if (PROFILE && now - lastPerf > 4000) { lastPerf = now; console.log('PERF', JSON.stringify({ renderer: TILED ? 'tiled' : 'legacy', zoom: +S.zoom.toFixed(1), fps: +perf.fps.toFixed(1), drawMs: +perf.render.toFixed(2), loopMs: +perf.frame.toFixed(2), tiledUpdateMs: +perf.tiled.toFixed(2), tiles: tiled?.stats.tiles ?? 0, level: tiled?.stats.level ?? 0 })); }
  perf.frame += (performance.now() - loopStart - perf.frame) * 0.05;
}
requestAnimationFrame(frame);

{ const q = new URLSearchParams(location.search); if (q.has('lat')) view.lat = +q.get('lat'); if (q.has('lng')) view.lng = +q.get('lng'); if (q.has('zoom')) T.zoom = +q.get('zoom'); if (q.has('debug')) setDebug(true); }
if (new URLSearchParams(location.search).has('summon')) summon({ viaMouse: true }); // debug: skip the palm gesture

// Game mode (lazy: Explore pays nothing until this resolves; the Explore/Play toggle appears when it has loaded)
import('./game/boot.js').then(({ bootGame }) => {
  gameHook = bootGame({
    view, T, S, gc, geoAt: () => geoAt(S.x, S.y), geoIndex, zoomMax: ZOOM_MAX, params,
    summon, summoned: () => summonK >= 0.99 || summonStart !== null, trackingReady: () => tracking === 'ready', lastSeen: () => lastSeen,
  });
}).catch((e) => console.warn('game module failed to load', e));
