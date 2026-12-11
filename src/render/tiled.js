import * as THREE from 'three';

/**
 * Tiled satellite Earth (Globe.gl tile engine) in an independent viewport.
 *
 *  size      -> CSS size of a square transparent canvas (the "viewport") around the Earth
 *  position  -> CSS translate of that canvas
 *  zoom      -> camera dolly toward the surface point facing the camera (the globe itself is never scaled)
 *  rotation  -> earth.rotation (set by the caller)
 *
 * Because the globe keeps a constant radius, the tile engine's distance-based level selection stays meaningful, and
 * resizing the Earth only changes how many screen pixels the same camera view is drawn into.
 */
export const PAD = 1.3;                 // viewport half-size = PAD x the Earth's on-screen radius (room for the glow)
const MAX_BACKING_PX = 1600;            // default cap on the drawing buffer in device px (CSS upscales beyond that); `maxBacking` adapts it
const MIN_TILE_LEVEL = 5;               // below this the 5400px Blue Marble texture is sharper than the tiles
const ENGINE_ON = 4.6, ENGINE_OFF = 4.1; // continuous level needed to switch the tile engine on / off (hysteresis)
const MAX_TILE_MESHES = 320;            // cache cap; beyond this the cache is flushed (Blue Marble shows meanwhile)
const FADE_MS = 350;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class TiledEarth {
  constructor({ globe, earth, renderer, camera, controls, globeEl, provider, globeR, camDist, attributionEl }) {
    Object.assign(this, { globe, earth, renderer, camera, globeEl, provider, globeR, camDist });
    this.engine = null; this.blueMarble = null; this.glow = null;
    earth.traverse((o) => {
      if (typeof o.updatePov === 'function' && 'thresholds' in o) this.engine = o;
      else if (o.isMesh && o.material === globe.globeMaterial()) this.blueMarble = o;
      else if (o.material?.type === 'ShaderMaterial') this.glow = o;
    });
    if (!this.engine) throw new Error('tile engine not found');
    this.engine.minLevel = MIN_TILE_LEVEL;
    this.engine.maxLevel = provider.maxLevel;
    // Fallback layer: the Blue Marble sphere stays visible just under the tiles (polar caps, tiles still loading, errors)
    this.bmScale = 0.998;
    this.blueMarble.scale.setScalar(this.bmScale);
    // OrbitControls.update() would clamp the camera back out to minDistance every frame; we dolly it ourselves
    controls.enabled = false; controls.update = () => false;
    // Globe.gl sizes its canvas (and a wrapper div) in inline px; make both follow our viewport element instead
    for (const el of [renderer.domElement, renderer.domElement.parentElement]) {
      if (el && el !== globeEl) { el.style.setProperty('width', '100%', 'important'); el.style.setProperty('height', '100%', 'important'); }
    }
    // Fixed vertical FOV: the whole Earth (limb) spans 1/PAD of the viewport at zoom 1
    const R = globeR, D = camDist;
    camera.fov = (2 * Math.atan((PAD * R) / Math.sqrt(D * D - R * R)) * 180) / Math.PI;
    camera.aspect = 1;
    this.maxBacking = MAX_BACKING_PX; this.maxMeshes = MAX_TILE_MESHES; this.backing = 0; this.c = null; this.cBase = null; this.resizedAt = 0; this.flushPending = false; this.on = false; this.offSince = 0;
    this.lastPov = 0; this.povKey = ''; this.lastZoom = 1; this.lastFast = 0;
    this.seen = new WeakSet(); this.fading = new Map();
    this.attrEl = attributionEl;
    if (attributionEl) {
      attributionEl.replaceChildren(...provider.attribution.flatMap((a, i) => {
        const el = document.createElement('a'); el.href = a.href; el.textContent = a.text; el.target = '_blank'; el.rel = 'noopener';
        return i ? [document.createTextNode(' | '), el] : [el];
      }));
    }
    this.stats = { wanted: 0, maxLevel: 0, tileM: 0, screenM: 0, upscale: 1, level: 0, tiles: 0, on: false, mPerPx: 0, near: 0, far: 0, alt: 0, flushes: 0 };
  }

  /** Zoom factor at which the screen wants tile level L (continuous), for this Earth size. */
  zoomForLevel(L) { return Math.pow(2, L - (this.cBase ?? this.c ?? 2)); }   // unbiased: the geographic zoom limit never depends on the navigation detail bias

  /** Call once per frame after earth.rotation has been set. R0 = on-screen radius at zoom 1; grow = summon scale 0..1. */
  update(now, { x, y, R0, grow, zoom, opacity, detail = 1, moving = false }) {
    const { camera, renderer, globeEl, engine, globeR: GR, camDist: D } = this;
    const R = R0 * grow;
    const W = Math.max(8, 2 * PAD * R);

    // --- independent viewport: size + position are pure CSS, the drawing buffer only re-allocates in 32px steps
    const pr = renderer.getPixelRatio();
    const B = Math.min(Math.ceil(W / 32) * 32, Math.floor(this.maxBacking / pr));
    if (B !== this.backing) { renderer.setSize(B, B, false); this.backing = B; this.resizedAt = now; }   // resizing clears the canvas: the caller must redraw
    globeEl.style.width = globeEl.style.height = `${W}px`;
    globeEl.style.transform = `translate(${x - W / 2}px, ${y - W / 2}px)`;

    // --- geographic zoom = camera dolly. Altitude above the facing point shrinks by exactly `zoom`.
    const alt = (D - GR) / zoom;
    camera.position.set(0, 0, GR + alt);
    camera.near = Math.max(alt * 0.4, 1e-3);                // never closer than the surface can get -> no clipping
    camera.far = GR + alt + GR * 1.35;                       // far side of the glow shell
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    this.blueMarble.visible = true;                          // three-globe hides it while a tile URL is set
    this.earth.position.set(0, 0, 0); this.earth.scale.setScalar(1);
    this.earth.updateMatrixWorld(true);

    // --- circular window once zoomed: keeps the Earth's physical footprint, hides the glow ring smoothly
    if (zoom > 1.002) {
      const r = R * (PAD + (1 - PAD) * smooth(1, 1.35, zoom));
      const c = W / 2;
      globeEl.style.maskImage = globeEl.style.webkitMaskImage =
        `radial-gradient(circle at ${c}px ${c}px, #000 ${Math.max(0, r - 2)}px, transparent ${r}px)`;
    } else globeEl.style.maskImage = globeEl.style.webkitMaskImage = 'none';
    if (this.glow) this.glow.visible = zoom < 1.6;

    // --- level of detail from on-screen pixel density, not camera distance alone
    // required tile level L satisfies 256*2^L = 2*pi*R_px*zoom (px per circumference), so L = log2(zoom) + c
    const tile = this.provider.tileSize ?? 256;
    const cRaw = Math.log2((2 * Math.PI * R0 * pr * (B / W > 1 ? 1 : B / W)) / tile);
    this.cBase = Math.round(cRaw * 4) / 4;
    // navigation detail bias: up to one tile level coarser while the hands are moving the view (fewer tiles to fetch/draw), restored gradually
    const c = Math.round((cRaw - (1 - detail) * 1.0) * 4) / 4;
    if (c !== this.c) {                                      // thresholds[i] = 8*k/2^i with k = 2^(c-1)  =>  level = log2(zoom) + c
      this.c = c;
      for (let i = 0; i < engine.thresholds.length; i++) engine.thresholds[i] = (8 * Math.pow(2, c - 1)) / Math.pow(2, i);
      this.povKey = '';
    }
    const Lc = Math.log2(zoom) + this.cBase;                 // 'wanted' stats and the on/off switch use the unbiased level
    const wasOn = this.on;
    this.on = Lc >= (wasOn ? ENGINE_OFF : ENGINE_ON);
    engine.visible = this.on;
    if (this.on) { this.offSince = 0; }
    else if (wasOn) this.offSince = now;
    if (!this.on && this.offSince && now - this.offSince > 3000 && engine.children.length > 1) { engine.clearTiles(); this.offSince = 0; }

    // --- throttled tile selection: skip while zoom is changing fast (don't request levels we are flying through)
    const fast = Math.abs(Math.log(zoom / this.lastZoom)) > 0.04; this.lastZoom = zoom;
    if (fast) this.lastFast = now;
    if (this.on) {
      const key = `${zoom.toFixed(3)}|${(this.earth.rotation.x * 1e4) | 0}|${(this.earth.rotation.y * 1e4) | 0}|${c}`;
      const settled = now - this.lastFast > 140;
      if (key !== this.povKey && now - this.lastPov > 120 && (settled || now - this.lastPov > 700)) {
        engine.updatePov(camera);
        this.povKey = key; this.lastPov = now;
        if (engine.children.length > this.maxMeshes + 120) this.flushPending = true;
      }
      // cache flush briefly falls back to the Blue Marble (a visible flash): only do it while the view is still
      if (this.flushPending && !moving && now - this.lastFast > 600) { this.flushPending = false; engine.clearTiles(); this.stats.flushes++; engine.updatePov(camera); this.povKey = key; this.lastPov = now;
      }
    }

    // --- fade tiles in as they arrive (lower levels stay underneath meanwhile)
    if (this.on) {
      for (const ch of engine.children) {
        if (!ch.isMesh || !ch.material || this.seen.has(ch)) continue;
        this.seen.add(ch);
        if (ch.material.map) { ch.material.transparent = true; ch.material.opacity = 0; this.fading.set(ch, now); }
      }
      for (const [ch, t0] of this.fading) {
        const k = Math.min(1, (now - t0) / FADE_MS);
        if (!ch.material) { this.fading.delete(ch); continue; }
        ch.material.opacity = k;
        if (k >= 1) { ch.material.transparent = false; ch.material.opacity = 1; this.fading.delete(ch); }
      }
    } else this.fading.clear();

    if (this.attrEl) this.attrEl.style.opacity = this.on && engine.children.length > 1 && opacity > 0.5 ? '1' : '0';
    // what limits detail right now? wanted = tile level the screen resolution would like (continuous); maxLevel = provider's
    const lat = Math.asin(Math.min(1, Math.max(-1, Math.sin(this.earth.rotation.x))));
    const tileM = (40075016.686 * Math.cos(lat)) / (tile * Math.pow(2, engine.level ?? 0));   // native ground m/px of the level in use
    const screenM = (6371000 * 2 * Math.PI) / (2 * Math.PI * R0 * zoom * pr * (B / W > 1 ? 1 : B / W));  // device-pixel ground m/px
    Object.assign(this.stats, {
      wanted: Lc, maxLevel: this.provider.maxLevel, tileM, screenM, upscale: Math.max(1, tileM / screenM),
      level: engine.level ?? 0, tiles: Math.max(0, engine.children.length - 1), on: this.on, alt,
      mPerPx: 6371000 / (R0 * zoom), near: camera.near, far: camera.far,
    });
  }
}
