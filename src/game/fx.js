import { interpolate, haversineKm } from './scoring.js';

const GOLD = '#ffd479', BLUE = '#7fd4ff', WHITE = '#ffffff';

/** Draws the current round's aircraft, guess/destination markers and the route arc on a full-screen 2D canvas. */
export class GameFx {
  constructor(canvas) { this.cv = canvas; this.c = canvas.getContext('2d'); this.dpr = 1; }
  /** project(lat, lng, lift) -> {x, y, ok} where lift is height above the surface as a fraction of the globe radius. */
  frame(now, { project, fx, show, clip }) {
    const cv = this.cv, c = this.c, dpr = devicePixelRatio || 1;
    if (cv.width !== Math.round(innerWidth * dpr) || cv.height !== Math.round(innerHeight * dpr)) { cv.width = Math.round(innerWidth * dpr); cv.height = Math.round(innerHeight * dpr); }
    c.setTransform(dpr, 0, 0, dpr, 0, 0); c.clearRect(0, 0, innerWidth, innerHeight);
    if (!show) return;
    const t = now / 1000;
    c.save(); if (clip) { c.beginPath(); c.arc(clip.x, clip.y, Math.max(0, clip.r - 3), 0, 7); c.clip(); }
    if (fx.route && fx.arcT > 0) this.#arc(c, project, fx.route, fx.arcT);
    if (fx.origin && fx.arcT > 0.02) this.#dot(c, project(fx.origin.lat, fx.origin.lng, 0), WHITE, 4, null);
    if (fx.dest && fx.arcT > 0.95) this.#pulse(c, project(fx.dest.lat, fx.dest.lng, 0), GOLD, t, true);
    if (fx.guess) this.#guess(c, project(fx.guess.lat, fx.guess.lng, 0), t);
    if (fx.flight && !fx.route) this.#plane(c, project, fx.flight, t);
    c.restore();
  }
  #dot(c, p, col, r) { if (!p.ok) return; c.beginPath(); c.arc(p.x, p.y, r, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = 1.5; c.strokeStyle = 'rgba(0,0,0,.7)'; c.stroke(); }
  #pulse(c, p, col, t, star) {
    if (!p.ok) return;
    const k = (t * 0.9) % 1; c.beginPath(); c.arc(p.x, p.y, 8 + k * 22, 0, 7); c.strokeStyle = col; c.globalAlpha = 0.7 * (1 - k); c.lineWidth = 2; c.stroke(); c.globalAlpha = 1;
    c.beginPath(); c.arc(p.x, p.y, 7, 0, 7); c.fillStyle = col; c.fill(); c.lineWidth = 2; c.strokeStyle = 'rgba(0,0,0,.75)'; c.stroke();
    c.beginPath(); c.arc(p.x, p.y, 2.5, 0, 7); c.fillStyle = '#4a3200'; c.fill();
  }
  /** Guess: a hollow blue diamond ring with a pin line, clearly different from the golden destination disc. */
  #guess(c, p, t) {
    if (!p.ok) return;
    const s = 9 + Math.sin(t * 3) * 0.8; c.save(); c.translate(p.x, p.y); c.rotate(Math.PI / 4);
    c.lineWidth = 3; c.strokeStyle = 'rgba(0,0,0,.7)'; c.strokeRect(-s / 1.4, -s / 1.4, s * 1.4, s * 1.4);
    c.lineWidth = 2; c.strokeStyle = BLUE; c.strokeRect(-s / 1.4, -s / 1.4, s * 1.4, s * 1.4); c.restore();
  }
  #arc(c, project, route, k) {
    const a = route.from, b = route.to, dkm = haversineKm(a.lat, a.lng, b.lat, b.lng), lift = Math.min(0.28, 0.04 + dkm / 40000), n = 64, upto = Math.max(1, Math.round(n * k));
    c.lineWidth = 2.5; c.lineCap = 'round'; c.setLineDash([]); c.strokeStyle = GOLD; c.shadowColor = 'rgba(255,212,121,.9)'; c.shadowBlur = 8;
    let open = false, last = null;
    c.beginPath();
    for (let i = 0; i <= upto; i++) {
      const u = i / n, g = interpolate(a, b, u), p = project(g.lat, g.lng, lift * Math.sin(Math.PI * u));
      if (!p.ok) { open = false; continue; }
      if (!open) { c.moveTo(p.x, p.y); open = true; } else c.lineTo(p.x, p.y);
      last = p;
    }
    c.stroke(); c.shadowBlur = 0;
    if (last && k < 1) { c.beginPath(); c.arc(last.x, last.y, 3.5, 0, 7); c.fillStyle = '#fff'; c.fill(); }
  }
  /** Aircraft icon oriented by the real heading: the nose points along the projected direction of travel on screen. */
  #plane(c, project, f, t) {
    const p = project(f.lat, f.lng, 0.012); if (!p.ok) return;
    let ang = 0;
    if (f.heading != null) {
      const h = (f.heading * Math.PI) / 180, d = 0.25, la = f.lat + d * Math.cos(h), lo = f.lng + (d * Math.sin(h)) / Math.max(0.2, Math.cos((f.lat * Math.PI) / 180));
      const q = project(la, lo, 0.012); if (q.ok) ang = Math.atan2(q.x - p.x, -(q.y - p.y));
    }
    const k = (t * 0.7) % 1; c.beginPath(); c.arc(p.x, p.y, 14 + k * 20, 0, 7); c.strokeStyle = WHITE; c.globalAlpha = 0.5 * (1 - k); c.lineWidth = 1.5; c.stroke(); c.globalAlpha = 1;
    c.save(); c.translate(p.x, p.y); c.rotate(ang);
    c.shadowColor = 'rgba(0,0,0,.8)'; c.shadowBlur = 6; c.fillStyle = WHITE;
    c.beginPath();                                   // simple airliner silhouette, nose up (-y)
    c.moveTo(0, -13); c.lineTo(2.2, -5); c.lineTo(12, 2); c.lineTo(12, 5); c.lineTo(2.2, 2.5); c.lineTo(1.6, 9); c.lineTo(5.5, 12); c.lineTo(5.5, 14); c.lineTo(0, 12.5);
    c.lineTo(-5.5, 14); c.lineTo(-5.5, 12); c.lineTo(-1.6, 9); c.lineTo(-2.2, 2.5); c.lineTo(-12, 5); c.lineTo(-12, 2); c.lineTo(-2.2, -5); c.closePath(); c.fill();
    c.restore();
    if (f.heading == null) { c.font = '10px sans-serif'; c.fillStyle = '#fff'; c.fillText('heading unknown', p.x + 14, p.y + 4); }
  }
}
