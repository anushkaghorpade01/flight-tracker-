import * as THREE from 'three';
import { geoIndex } from './geo.js';

const D2R = Math.PI / 180;
const STYLE = {
  country: { font: '700 13px -apple-system, "Inter", sans-serif', fill: '#ffffff', caps: true, ls: 2, dot: 0 },
  state: { font: 'italic 600 12px -apple-system, "Inter", sans-serif', fill: '#d6ebff', caps: false, ls: 0.5, dot: 0 },
  city: { font: '600 13px -apple-system, "Inter", sans-serif', fill: '#ffffff', caps: false, ls: 0, dot: 3 },
  town: { font: '500 11.5px -apple-system, "Inter", sans-serif', fill: '#f2f2f2', caps: false, ls: 0, dot: 2 },
};
const _p = new THREE.Vector3(), _c = new THREE.Vector3(), _o = new THREE.Vector3(), _n = new THREE.Vector3(), _v = new THREE.Vector3();

/**
 * Map labels drawn on one full-screen 2D canvas (no DOM churn). Candidates come from the in-memory geo index at <= 7 Hz
 * (zoom tier from visible radius in km); every frame only projects the chosen items, culls (far side / outside the
 * circular window) and resolves overlaps greedily by priority.
 */
export class Labels {
  constructor(canvas, globeR) {
    this.cv = canvas; this.c = canvas.getContext('2d'); this.R = globeR;
    this.items = []; this.lastPick = 0; this.pickKey = ''; this.widths = new Map(); this.shown = 0; this.radiusKm = 0; this.ms = 0; this.drawn = [];
  }

  #width(text, st) {
    const k = st.font + text; let w = this.widths.get(k);
    if (w === undefined) { this.c.font = st.font; this.c.letterSpacing = `${st.ls}px`; w = this.c.measureText(st.caps ? text.toUpperCase() : text).width; this.widths.set(k, w); }
    return w;
  }

  /** args: x,y window centre (css px), Rwin window radius, R0 unzoomed radius, zoom, centre {lat,lng}, camera, earth, toScreen(ndc)->{x,y} */
  frame(now, { on, alpha, x, y, Rwin, R0, zoom, center, camera, earth, toScreen }) {
    const cv = this.cv, c = this.c, t0 = performance.now();
    if (!on || !center) { if (cv.style.opacity !== '0') cv.style.opacity = '0'; this.shown = 0; return; }
    const dpr = devicePixelRatio || 1;
    if (cv.width !== Math.round(innerWidth * dpr) || cv.height !== Math.round(innerHeight * dpr)) { cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr); this.widths.clear(); }
    cv.style.opacity = String(alpha);
    this.radiusKm = Math.min(6371, (6371 * Rwin) / (R0 * zoom));
    // candidate refresh: throttled, and only when the view moved noticeably
    const key = `${center.lat.toFixed(2)}|${center.lng.toFixed(2)}|${Math.round(Math.log2(this.radiusKm) * 3)}|${geoIndex.ready.countries}${geoIndex.ready.admin}${geoIndex.ready.places}`;
    if (key !== this.pickKey && now - this.lastPick > 140) {
      this.lastPick = now; this.pickKey = key;
      this.items = geoIndex.candidates(center.lat, center.lng, this.radiusKm).sort((a, b) => b.prio - a.prio).slice(0, 160);
      for (const it of this.items) {
        const phi = it.lat * D2R, lam = it.lng * D2R;
        it.v = new THREE.Vector3(this.R * Math.cos(phi) * Math.sin(lam), this.R * Math.sin(phi), this.R * Math.cos(phi) * Math.cos(lam));
      }
    }
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, innerWidth, innerHeight);
    if (!this.items.length) return;
    earth.updateMatrixWorld(); camera.updateMatrixWorld();
    earth.getWorldPosition(_o); camera.getWorldPosition(_c);
    c.save(); c.beginPath(); c.arc(x, y, Math.max(0, Rwin - 3), 0, 7); c.clip();
    c.textBaseline = 'middle'; c.lineJoin = 'round';
    const boxes = [{ x0: x - 80, y0: y - 14, x1: x + 80, y1: y + 46 }]; let n = 0;   // keep the crosshair + its readout clear
    for (const it of this.items) {
      if (n >= 70) break;
      _p.copy(it.v).applyMatrix4(earth.matrixWorld);
      _n.subVectors(_p, _o);                                  // outward normal at the label
      if (_n.dot(_v.subVectors(_c, _p)) <= 0) continue;        // far side of the globe
      _p.project(camera);
      if (_p.z > 1 || _p.z < -1) continue;
      const s = toScreen(_p.x, _p.y);
      if (Math.hypot(s.x - x, s.y - y) > Rwin - 8) continue;   // outside the circular window
      const st = STYLE[it.kind], w = this.#width(it.text, st), h = 16;
      const bx = s.x + (st.dot ? st.dot + 3 : -w / 2), box = { x0: bx - 3, y0: s.y - h / 2 - 1, x1: bx + w + 3, y1: s.y + h / 2 + 1 };
      if (st.dot) box.x0 = s.x - st.dot - 2;
      if (boxes.some((b) => box.x0 < b.x1 && box.x1 > b.x0 && box.y0 < b.y1 && box.y1 > b.y0)) continue;   // overlap: lower priority loses
      boxes.push(box); n++;
      c.font = st.font; c.letterSpacing = `${st.ls}px`;
      const txt = st.caps ? it.text.toUpperCase() : it.text;
      c.lineWidth = 3.5; c.strokeStyle = 'rgba(0,0,0,.78)'; c.fillStyle = st.fill;
      if (st.dot) { c.beginPath(); c.arc(s.x, s.y, st.dot, 0, 7); c.fill(); c.lineWidth = 1.2; c.stroke(); c.lineWidth = 3.5; }
      c.strokeText(txt, bx, s.y); c.fillText(txt, bx, s.y);
    }
    c.restore();
    this.shown = n; this.ms += (performance.now() - t0 - this.ms) * 0.05;
  }
}
