/**
 * Lightweight session recorder. One sample per second (ring buffer, ~30 min) plus a capped event log. Nothing is sent anywhere:
 * the data stays in memory until you export it (press E, or call __diag.export()), which downloads a JSON file.
 */
export class Diag {
  constructor({ maxSamples = 1800, maxEvents = 600 } = {}) {
    this.samples = []; this.events = []; this.frames = []; this.maxFrames = 2400; this.maxSamples = maxSamples; this.maxEvents = maxEvents;
    this.t0 = performance.now(); this.lastSample = this.t0; this.meta = {};
    this.win = this.#fresh(); this.counts = {};
  }
  #fresh() { return { frames: 0, spike25: 0, spike50: 0, spike100: 0, worst: 0, ageMax: 0, results: 0, fail: {} }; }
  setMeta(m) { Object.assign(this.meta, m); }
  /** render frame gap in ms (only meaningful while the Earth is on screen) */
  frame(gapMs) {
    const w = this.win; w.frames++; if (gapMs > w.worst) w.worst = gapMs;
    if (gapMs > 25) w.spike25++; if (gapMs > 50) w.spike50++; if (gapMs > 100) w.spike100++;
  }
  /** raw hand landmarks of one tracking result (last ~80 s kept) so a real session can be replayed through the classifier offline */
  record(t, hands) {
    const r = (a) => { const o = []; for (const p of a) o.push(Math.round(p.x * 1000) / 1000, Math.round(p.y * 1000) / 1000, Math.round(p.z * 1000) / 1000); return o; };
    this.frames.push({ t: Math.round(t), h: hands.map((h) => ({ l: h.label, s: Math.round((h.score ?? 0) * 100) / 100, lm: r(h.landmarks), wl: r(h.worldLandmarks) })) });
    if (this.frames.length > this.maxFrames) this.frames.shift();
  }
  /** a tracking result was delivered; ageMs = now - camera capture time */
  result(ageMs) { this.win.results++; if (ageMs > this.win.ageMax) this.win.ageMax = ageMs; }
  /** gesture recognition failure / notable event (counted per second, and logged with its time) */
  fail(kind, detail = '') { this.win.fail[kind] = (this.win.fail[kind] ?? 0) + 1; this.counts[kind] = (this.counts[kind] ?? 0) + 1; this.event(kind, detail); }
  event(kind, detail = '') {
    const last = this.events[this.events.length - 1], t = Math.round(performance.now() - this.t0);
    if (last && last.kind === kind && last.detail === detail && t - last.t < 500) { last.n = (last.n ?? 1) + 1; return; }   // collapse bursts
    this.events.push({ t, kind, detail }); if (this.events.length > this.maxEvents) this.events.shift();
  }
  /** call every frame; `snap()` is only invoked once a second */
  tick(now, snap) {
    if (now - this.lastSample < 1000) return;
    const w = this.win, s = snap();
    s.t = Math.round(now - this.t0); s.dt = Math.round(now - this.lastSample);
    Object.assign(s, { frameSpikes25: w.spike25, frameSpikes50: w.spike50, frameSpikes100: w.spike100, worstFrameMs: Math.round(w.worst), renderedFrames: w.frames, resultAgeMaxMs: Math.round(w.ageMax), failures: w.fail });
    s.resultAgeNowMs = Math.round(now - (s.lastResultAt ?? now)); delete s.lastResultAt;
    this.samples.push(s); if (this.samples.length > this.maxSamples) this.samples.shift();
    this.win = this.#fresh(); this.lastSample = now;
  }
  summary() {
    const a = this.samples.filter((s) => s.handsTracked), pct = (arr, p) => { if (!arr.length) return null; const b = [...arr].sort((x, y) => x - y); return +b[Math.min(b.length - 1, Math.floor(p * b.length))].toFixed(1); };
    const col = (k, src = this.samples) => src.map((s) => s[k]).filter((v) => typeof v === 'number');
    return {
      seconds: this.samples.length, activeSeconds: a.length,
      cameraHz: { p5: pct(col('camHz'), 0.05), median: pct(col('camHz'), 0.5) },
      trackingHz: { p5: pct(col('trackHz'), 0.05), median: pct(col('trackHz'), 0.5) },
      trackingHzWhileHandVisible: { p5: pct(col('trackHz', a), 0.05), median: pct(col('trackHz', a), 0.5) },
      inferMs: { median: pct(col('inferMs'), 0.5), p95: pct(col('inferMs'), 0.95) },
      resultAgeMs: { median: pct(col('e2eMs'), 0.5), worst: Math.max(0, ...col('resultAgeMaxMs')) },
      renderFps: { p5: pct(col('fps'), 0.05), median: pct(col('fps'), 0.5) },
      frameSpikes: { over25ms: col('frameSpikes25').reduce((x, y) => x + y, 0), over50ms: col('frameSpikes50').reduce((x, y) => x + y, 0), over100ms: col('frameSpikes100').reduce((x, y) => x + y, 0) },
      qualityChanges: Math.max(0, ...col('qualityChanges')), failures: this.counts,
    };
  }
  export() {
    const data = { app: 'sky-game', exportedAt: new Date().toISOString(), userAgent: navigator.userAgent, dpr: devicePixelRatio, screen: [screen.width, screen.height], meta: this.meta, summary: this.summary(), events: this.events, samples: this.samples, frames: this.frames };
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: `sky-diag-${Date.now()}.json` });
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 5000);
    return data.summary;
  }
}
