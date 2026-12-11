/**
 * Adaptive render budget that protects hand tracking.
 *
 * Baseline: the highest tracking rate the webcam + inference sustain while the Earth is not being drawn (measured right after the
 * tracker starts, before summon; if the Earth is summoned first, the camera's own frame rate is used). Quality is judged against
 * that baseline, not a fixed number. The controller steps through discrete levels (canvas cap + tile-mesh budget) and is
 * deliberately sluggish so it cannot oscillate:
 *   - evaluates every 2 s on a 2 s average
 *   - degrades after 2 consecutive bad windows (ratio < 0.8) and >= 8 s since the last change
 *   - upgrades only after 5 consecutive good windows (ratio >= 0.9), >= 20 s since the last change, and never to a level that
 *     caused a degrade in the last 90 s
 * Navigation detail (one tile level coarser while the hands move, restored gradually) is separate and never resizes the canvas.
 */
export const LEVELS = [{ cap: 1600, meshes: 320 }, { cap: 1280, meshes: 240 }, { cap: 1024, meshes: 160 }, { cap: 800, meshes: 100 }];

export class Quality {
  constructor({ tiled, tracker, enabled = true }) {
    Object.assign(this, { tiled, tracker, enabled });
    this.level = 0; this.baseHz = 0; this.baseInfer = 0; this.baseSamples = []; this.baseDone = false;
    this.trial = null; this.noDegradeUntil = 0; this.reverted = 0; this.lastEval = 0; this.lastChange = -1e9; this.bad = 0; this.good = 0; this.banned = {}; this.changes = 0; this.ratio = 1;
    this.win = { n: 0, hz: 0, infer: 0 }; this.detail = 1; this.stillSince = 0;
    this.readyAt = 0;
    if (enabled) this.apply();
  }
  apply() { const L = LEVELS[this.level]; this.tiled.maxBacking = L.cap; this.tiled.maxMeshes = L.meshes; }

  /** Per frame. `idle` = Earth not being drawn yet (pre-summon); `moving` = a hand is navigating / zooming / repositioning. */
  update(now, dt, { idle, moving }) {
    const st = this.tracker.stats;
    // navigation detail: drop fast when moving, regain ~1 level per 1.5 s after 300 ms of stillness
    if (moving) { this.detail = Math.max(0, this.detail - dt * 5); this.stillSince = now; }
    else if (now - this.stillSince > 300) this.detail = Math.min(1, this.detail + dt / 1.5);
    if (!this.enabled || st.mode === 'loading' || !st.camHz) return;
    // ---- baseline (webcam + inference only); the first 3 s after the tracker starts are warm-up and ignored
    this.readyAt ||= now;
    if (!this.baseDone) {
      if (now - this.readyAt < 3000) return;
      if (idle) { this.baseSamples.push([st.trackHz, st.inferMs]); if (this.baseSamples.length > 400) this.baseSamples.shift(); }
      if (!idle || this.baseSamples.length >= 300) {
        const hz = this.baseSamples.map((s) => s[0]).filter(Boolean).sort((a, b) => a - b);
        this.baseHz = hz.length >= 120 ? hz[Math.floor(hz.length * 0.5)] : st.camHz * 0.9;
        this.baseInfer = this.baseSamples.length ? this.baseSamples.reduce((a, s) => a + s[1], 0) / this.baseSamples.length : st.inferMs;
        this.baseDone = true;
      }
      return;
    }
    if (idle) return;
    this.win.n++; this.win.hz += st.trackHz; this.win.infer += st.inferMs;
    if (now - this.lastEval < 2000) return;
    const hz = this.win.hz / this.win.n, infer = this.win.infer / this.win.n;
    this.win = { n: 0, hz: 0, infer: 0 }; this.lastEval = now;
    const slow = hz < 0.8 * this.baseHz || (hz < 0.9 * this.baseHz && infer > 1.6 * this.baseInfer);
    this.ratio = hz / this.baseHz;
    if (slow) { this.bad++; this.good = 0; } else if (hz >= 0.9 * this.baseHz) { this.good++; this.bad = 0; } else { this.good = 0; this.bad = 0; }
    const since = now - this.lastChange;
    // A degrade is a trial: if tracking did not improve by >= 10 % within two windows, rendering was not the bottleneck.
    // Undo it and leave quality alone for 2 minutes instead of shrinking the canvas for nothing.
    if (this.trial && since >= 4000) {
      const t = this.trial; this.trial = null;
      if (hz < t.hz * 1.1) { this.level = t.from; this.noDegradeUntil = now + 120000; this.reverted++; this.#changed(now); this.banned[t.from] = 0; return; }
    }
    if (this.bad >= 2 && since >= 8000 && this.level < LEVELS.length - 1 && now >= this.noDegradeUntil) {
      this.banned[this.level] = now + 90000; this.trial = { from: this.level, hz }; this.level++; this.#changed(now);
    } else if (this.good >= 5 && since >= 20000 && this.level > 0 && !(this.banned[this.level - 1] > now)) { this.level--; this.#changed(now); }
  }
  #changed(now) { this.lastChange = now; this.bad = this.good = 0; this.changes++; this.apply(); }
}
