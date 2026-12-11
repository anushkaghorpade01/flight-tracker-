import * as THREE from 'three';
import { distM, bearingDeg } from './providers.js';

const rad = (d) => (d * Math.PI) / 180;
const CELL = 0.003, FETCH_R = 450, ARROW_MAX_M = 45, EYE = 1.6;
const BASE_FOV = 80;

/**
 * Street-level layer: a portal inside the Earth's circular window.
 * Genuine 360 panoramas are mapped on a sphere; ordinary photos are shown as an undistorted flat photo placed at its
 * compass heading (never stretched into a fake panorama). Movement arrows link to nearby images of the same kind.
 */
export class StreetView {
  constructor({ el, provider, attrEl }) {
    Object.assign(this, { el, provider, attrEl });
    this.renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.canvas = this.renderer.domElement;
    el.append(this.canvas);
    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.05, 200);
    this.content = new THREE.Group(); this.arrows = new THREE.Group();
    this.scene.add(this.content, this.arrows);
    this.item = null; this.avail = null; this.near = [];
    this.bearing = 0; this.pitch = 0; this.zoom = 1; this.backing = 0;
    this.cache = new Map(); this.inflight = null; this.lastProbe = 0; this.loading = false; this.error = '';
    this.requests = 0;
    this.ray = new THREE.Raycaster(); this.hover = null;
    this.onChange = null;
    this.#pointer();
    this.attrEl.replaceChildren(...provider.attribution.map((a) => Object.assign(document.createElement('a'), { href: a.href, textContent: a.text, target: '_blank', rel: 'noopener' })));
  }

  /* -------- availability near a point (cached by ~300 m cell; one request per cell, aborted when superseded) */
  probe(lat, lng, visibleM, now) {
    const ci = Math.floor(lat / CELL), cj = Math.floor(lng / CELL), key = `${ci}_${cj}`;
    const cached = this.cache.get(key);
    if (!cached && !this.loading) {
      this.inflight?.abort(); const ac = (this.inflight = new AbortController());
      this.loading = true; this.requests++;
      this.provider.nearby((ci + 0.5) * CELL, (cj + 0.5) * CELL, FETCH_R, ac.signal)
        .then((items) => { this.cache.set(key, items); if (this.cache.size > 40) this.cache.delete(this.cache.keys().next().value); this.error = ''; })
        .catch((e) => { if (e.name !== 'AbortError') { this.cache.set(key, []); this.error = String(e.message ?? e); } })
        .finally(() => { this.loading = false; });
    }
    const items = cached ?? [];
    const r = Math.min(150, Math.max(30, visibleM * 0.9));
    let bp = null, bf = null;
    for (const it of items) {
      const d = distM(lat, lng, it.lat, it.lng);
      if (d > (it.pano ? r * 1.5 : r)) continue;                // a 360 within 1.5x the radius beats a nearer flat photo
      if (it.pano) { if (!bp || d < bp.d) bp = { item: it, d }; } else if (!bf || d < bf.d) bf = { item: it, d };
    }
    const best = bp ?? bf;
    this.avail = best ? { item: best.item, dist: best.d, pano: best.item.pano } : null;
    return this.avail;
  }

  /* -------- load an image and show it */
  async open(item, bearing = null) {
    this.loading = true; this.error = '';
    try {
      const tex = await new THREE.TextureLoader().setCrossOrigin('anonymous').loadAsync(item.url);
      tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      this.#show(item, tex, bearing);
      return true;
    } catch (e) { this.error = `image failed: ${e.message ?? e}`; return false; }
    finally { this.loading = false; }
  }

  #show(item, tex, bearing) {
    for (const o of [...this.content.children]) { this.content.remove(o); o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }
    this.item = item;
    if (item.pano) {
      const g = new THREE.SphereGeometry(50, 96, 48); g.scale(-1, 1, 1);           // inside-out, u increases clockwise seen from above
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: tex }));
      m.rotation.y = rad(270 - item.heading);                                        // image centre (u=.5) -> compass heading
      this.content.add(m);
      this.bearing = bearing ?? item.heading; this.pitch = 0;
    } else {
      // ordinary photo: true angular size, no stretching. FOV unknown => assume a typical phone camera.
      const fov = item.fov ?? 65, w = 2 * 10 * Math.tan(rad(fov / 2)), h = w * (tex.image.height / tex.image.width);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map: tex }));
      m.position.set(10 * Math.sin(rad(item.heading)), 0, -10 * Math.cos(rad(item.heading))); m.lookAt(0, 0, 0);
      this.content.add(m);
      this.bearing = item.heading; this.pitch = 0;
    }
    this.#buildArrows(item);
    this.onChange?.();
  }

  #buildArrows(item) {
    for (const o of [...this.arrows.children]) { this.arrows.remove(o); o.geometry?.dispose(); o.material?.dispose(); }
    this.hover = null;
    if (!item.pano) return;                                                       // photos have no walkable panorama graph here
    const pool = [...this.cache.values()].flat().filter((n) => n.pano && n.id !== item.id);
    const byBucket = new Map();
    for (const n of pool) {
      const d = distM(item.lat, item.lng, n.lat, n.lng);
      if (d < 3 || d > ARROW_MAX_M) continue;
      const b = bearingDeg(item.lat, item.lng, n.lat, n.lng), k = Math.round(b / 40);
      if (!byBucket.has(k) || byBucket.get(k).d > d) byBucket.set(k, { n, d, b });
    }
    const shape = new THREE.Shape(); shape.moveTo(0, 0.55); shape.lineTo(0.5, -0.15); shape.lineTo(0.22, -0.15); shape.lineTo(0, 0.12); shape.lineTo(-0.22, -0.15); shape.lineTo(-0.5, -0.15); shape.closePath();
    const geo = new THREE.ShapeGeometry(shape);
    for (const { n, b } of byBucket.values()) {
      const a = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.5, side: THREE.DoubleSide, depthTest: false }));
      a.rotation.set(-Math.PI / 2, 0, -rad(b));                                    // lie on the ground, tip toward bearing b
      a.position.set(3.2 * Math.sin(rad(b)), -EYE, -3.2 * Math.cos(rad(b)));
      a.renderOrder = 10; a.userData.node = n;
      this.arrows.add(a);
    }
  }

  async goTo(node) {
    if (this.loading) return;
    this.canvas.style.transition = 'opacity .12s'; this.canvas.style.opacity = '0.35';
    const keep = this.bearing;
    const ok = await this.open(node, keep);
    this.canvas.style.opacity = '1';
    return ok;
  }

  close() {
    for (const o of [...this.content.children]) { this.content.remove(o); o.geometry?.dispose(); o.material?.map?.dispose(); o.material?.dispose(); }
    for (const o of [...this.arrows.children]) { this.arrows.remove(o); o.geometry?.dispose(); o.material?.dispose(); }
    this.item = null;
  }

  /* -------- gestures: both map 1:1 onto the circular window (a grab: the scene follows the hand) */
  look(dpx, dpy) {
    const ppr = (this.size / 2) / Math.tan(rad(this.camera.fov) / 2);
    this.bearing = (this.bearing - (dpx / ppr) * 180 / Math.PI + 360) % 360;
    this.pitch = Math.max(-85, Math.min(85, this.pitch + (dpy / ppr) * 180 / Math.PI));
  }

  /* -------- per-frame: place the viewport in the Earth's window and render */
  update({ x, y, R, opacity, scale = 1, fovBoost = 1, zoom }) {
    const W = Math.max(8, 2 * R); this.size = W;
    const pr = this.renderer.getPixelRatio(), B = Math.min(Math.ceil(W / 32) * 32, Math.floor(2048 / pr));
    if (B !== this.backing) { this.renderer.setSize(B, B, false); this.backing = B; }
    const s = this.el.style;
    s.width = s.height = `${W}px`; s.transform = `translate(${x - W / 2}px, ${y - W / 2}px) scale(${scale})`; s.opacity = String(opacity);
    this.attrEl.style.opacity = opacity > 0.5 ? '1' : '0';
    if (opacity <= 0.001) return;
    this.zoom = zoom;
    const fov = 2 * Math.atan(Math.tan(rad(BASE_FOV / 2)) / zoom * fovBoost) * 180 / Math.PI;
    this.camera.fov = Math.min(150, fov); this.camera.updateProjectionMatrix();
    this.camera.rotation.set(rad(this.pitch), -rad(this.bearing), 0, 'YXZ');
    this.arrows.visible = !!this.item?.pano;
    this.renderer.render(this.scene, this.camera);
  }

  /* -------- mouse: drag to look, click an arrow to move (fallback / initial navigation) */
  #pointer() {
    let down = null;
    const ndc = (e) => { const r = this.canvas.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); };
    const pick = (e) => { this.ray.setFromCamera(ndc(e), this.camera); return this.ray.intersectObjects(this.arrows.children, false)[0]?.object ?? null; };
    this.el.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, moved: 0 }; this.el.setPointerCapture(e.pointerId); });
    this.el.addEventListener('pointermove', (e) => {
      if (down) { this.look(e.clientX - down.x, e.clientY - down.y); down.moved += Math.abs(e.clientX - down.x) + Math.abs(e.clientY - down.y); down.x = e.clientX; down.y = e.clientY; }
      const h = pick(e);
      if (h !== this.hover) { if (this.hover) this.hover.material.opacity = 0.5; this.hover = h; if (h) h.material.opacity = 0.95; this.el.style.cursor = h ? 'pointer' : 'grab'; }
    });
    this.el.addEventListener('pointerup', (e) => { if (down && down.moved < 4) { const h = pick(e); if (h) this.goTo(h.userData.node); } down = null; });
  }
}
