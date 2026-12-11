import { GameMachine, STATE } from './state.js';
import { SCORING, haversineKm, scoreForDistance, maxTotal, interpolate } from './scoring.js';

export const HOLD = {
  holdMs: 1000,          // thumbs-up hold to submit / advance
  armMs: 120,            // thumbs must be seen this long before a hold starts (ignores single-frame misclassification)
  graceMs: 100,          // dropout tolerated inside a hold (one or two missed frames) before it cancels
  releaseMs: 350,        // thumbs must be absent this long before another confirmation can begin
  cameraMs: 3600,        // reveal: camera move
  arcMs: 1800,           // reveal: route draw
  settleMs: 700,         // reveal: pause before the results panel
};

/**
 * Game controller. Knows rules and sequencing, nothing about WebGL, MediaPipe or the DOM: those arrive through `cam` (camera
 * and crosshair), `ui` (presentation), `flights` (data) and `store` (persistence). `tick(now, input)` is called every frame with
 * the already-interpreted gesture state {thumbs, trackOk}; no network or heavy work happens in it.
 */
export class Game {
  constructor({ flights, cam, ui, store, geoText = () => '', now = () => performance.now() }) {
    this.flights = flights; this.cam = cam; this.ui = ui; this.store = store; this.geoText = geoText; this.now = now;
    this.m = new GameMachine();
    this.token = 0; this.ctl = null; this.active = false;
    this.loc = null; this.rounds = []; this.used = new Set(); this.total = 0; this.round = null; this.guess = null;
    this.h = { armSince: null, offSince: null, needRelease: true, t0: null, kind: null, progress: 0 };
    this.fx = { flight: null, guess: null, origin: null, dest: null, arcT: 0, route: null };
    this.reveal = null; this.notice = null;
    this.m.on((to, from, action) => this.#onState(to, from, action));
  }

  get state() { return this.m.state; }
  get locked() { return this.active && !this.m.perm.nav; }
  get best() { return this.store.get(); }

  /* ------------------------------------------------------------------ lifecycle */
  enter() { if (this.active) return; this.active = true; this.m.do('reset'); this.#resetRun(); this.ui.show(this.m.state, this.#view()); }
  exit() {
    this.token++; this.ctl?.abort(); this.cam.cancel(); this.cam.lock(false); this.active = false; this.m.do('reset'); this.#resetRun(); this.ui.hide();
  }
  #resetRun() { this.rounds = []; this.used = new Set(); this.total = 0; this.round = null; this.guess = null; this.reveal = null; this.#clearFx(); this.#resetHold(true); }
  #clearFx() { this.fx = { flight: null, guess: null, origin: null, dest: null, arcT: 0, route: null }; }

  /** Player chose where they are. */
  start(loc, { allowDemo = false } = {}) {
    if (!this.active || !loc || !Number.isFinite(loc.lat) || !Number.isFinite(loc.lng)) return false;
    if (this.m.state === STATE.LOCATION) { if (!this.m.do('chooseLocation')) return false; } else return false;
    this.loc = { lat: loc.lat, lng: loc.lng, label: loc.label || '' }; this.allowDemo = allowDemo;
    this.#beginRound();
    return true;
  }
  playAgain() { if (!this.m.can('playAgain')) return false; const loc = this.loc; this.#resetRun(); this.m.do('playAgain'); this.#beginRound(); return !!loc; }
  /** Retry after a failed lookup (state is LOCATION with an error), possibly with a different location / demo flights. */
  retry({ allowDemo } = {}) { if (this.loc && this.m.state === STATE.LOCATION) { if (allowDemo !== undefined) this.allowDemo = allowDemo; return this.start(this.loc, { allowDemo: this.allowDemo }); } return false; }

  /* ------------------------------------------------------------------ rounds */
  async #beginRound() {
    const token = ++this.token; this.ctl?.abort(); const ctl = this.ctl = new AbortController();
    this.round = null; this.guess = null; this.#clearFx(); this.cam.lock(true); this.#resetHold(true);
    const n = this.rounds.length + 1;
    this.ui.finding({ round: n, total: SCORING.rounds, message: n === 1 ? 'Looking for a flight near you…' : 'Looking for the next flight…' });
    try {
      const res = await this.flights.findFlight({
        lat: this.loc.lat, lng: this.loc.lng, exclude: this.used, signal: ctl.signal, allowDemo: this.allowDemo,
        onProgress: (p) => { if (token === this.token) this.ui.finding({ round: n, total: SCORING.rounds, message: p.message }); },
      });
      if (token !== this.token || this.m.state !== STATE.FINDING) return;            // stale response: the player moved on
      const f = res.flight;
      if (!f?.destination || !f?.position || this.used.has(f.id)) throw Object.assign(new Error('unusable flight'), { code: 'no-flight' });
      this.used.add(f.id);
      this.round = { n, flight: f, mode: res.mode, notice: res.notice, radiusKm: res.radiusKm, guess: null, result: null };
      this.fx.flight = { lat: f.position.lat, lng: f.position.lng, heading: f.headingDeg };
      this.notice = res.notice || null;
      // Show the player's area and the aircraft together; a recorded flight may be far from the player: then just the aircraft.
      const near = haversineKm(this.loc.lat, this.loc.lng, f.position.lat, f.position.lng) < 900;
      await this.cam.frame(near ? [this.loc, f.position] : [f.position], { ms: n === 1 ? 2600 : 2200, minRadiusKm: 120 });
      if (token !== this.token || this.m.state !== STATE.FINDING) return;
      this.m.do('flightFound');
    } catch (e) {
      if (token !== this.token || e?.code === 'aborted' || e?.name === 'AbortError') return;
      this.cam.lock(false);
      this.error = { code: e?.code || 'network', message: e?.message || 'Could not load a flight.' };
      this.m.do('findFailed');
    }
  }

  /** Clues shown to the player. Deliberately built from an allow-list of fields: origin/destination never enter this object. */
  clues() {
    const f = this.round?.flight; if (!f) return null;
    const near = this.geoText(f.position.lat, f.position.lng);
    return {
      mode: this.round.mode, notice: this.round.notice, capturedAt: f.capturedAt, attribution: f.attribution,
      airline: f.airline?.name || null, flightNumber: f.flightNumber || f.callsign || null,
      aircraft: f.aircraft?.description || f.aircraft?.icaoType || null,
      altitudeFt: f.altitudeFt ?? null, groundSpeedKt: f.groundSpeedKt ?? null, headingDeg: f.headingDeg ?? null,
      location: near || null, round: this.round.n, rounds: SCORING.rounds, score: this.total,
    };
  }

  /* ------------------------------------------------------------------ submission */
  /** Fallback (button / Space): lock the Earth, capture the crosshair and submit at once. */
  submitNow() {
    if (!this.active || this.m.state !== STATE.GUESSING) return false;
    if (!this.#capture()) return false;
    this.m.do('beginConfirm'); return this.#submit();
  }
  #capture() {
    const g = this.cam.crosshair();
    if (!g || !Number.isFinite(g.lat) || !Number.isFinite(g.lng)) { this.ui.hint('Aim the crosshair at the Earth first.'); return false; }
    this.guess = { lat: g.lat, lng: g.lng }; this.cam.lock(true); return true;
  }
  #submit() {
    const r = this.round;
    if (!r || r.result || this.m.state !== STATE.CONFIRMING || !this.guess) return false;       // each round scores exactly once
    const d = r.flight.destination, km = haversineKm(this.guess.lat, this.guess.lng, d.lat, d.lng), points = scoreForDistance(km);
    r.result = { guess: this.guess, distanceKm: km, points };
    this.rounds.push({ n: r.n, flight: r.flight, mode: r.mode, ...r.result });
    try {   // leaves a trace in the diagnostics export (key E) so a wrong flight can be audited afterwards
      const f = r.flight; globalThis.__diag?.event?.('game-round', JSON.stringify({ round: r.n, id: f.id, callsign: f.callsign, flightNumber: f.flightNumber, source: f.source, capturedAt: f.capturedAt,
        position: f.position, altitudeFt: f.altitudeFt, headingDeg: f.headingDeg, origin: f.origin && { iata: f.origin.iata, lat: f.origin.lat, lng: f.origin.lng }, destination: { iata: d.iata, lat: d.lat, lng: d.lng },
        routeCheck: f.routeCheck, guess: this.guess, distanceKm: Math.round(km), points }));
    } catch { /* diagnostics must never affect the game */ }
    this.total += points;
    if (!this.m.do('submit')) return false;
    this.#resetHold(true);
    this.#startReveal(r);
    return true;
  }

  /* ------------------------------------------------------------------ reveal */
  async #startReveal(r) {
    const token = this.token, f = r.flight, o = f.origin, d = f.destination;
    this.fx.guess = { ...r.result.guess }; this.fx.origin = null; this.fx.dest = null; this.fx.arcT = 0;
    this.reveal = { t0: null, phase: 'camera' };
    this.ui.revealing({ round: r.n, rounds: SCORING.rounds });
    const pts = [r.result.guess, d, ...(o ? [o] : [])];
    await this.cam.frame(pts, { ms: HOLD.cameraMs, zoomOutFirst: true, minRadiusKm: 80 });
    if (token !== this.token || this.m.state !== STATE.REVEALING) return;
    this.fx.origin = o ? { lat: o.lat, lng: o.lng } : null; this.fx.dest = { lat: d.lat, lng: d.lng };
    this.fx.route = o ? { from: o, to: d } : null;
    this.reveal = { t0: this.now(), phase: 'arc' };
    this.ui.revealed({ flight: f, result: r.result, round: r.n, rounds: SCORING.rounds, total: this.total, partial: true });
  }

  /* ------------------------------------------------------------------ next round / final */
  next() {
    if (!this.active) return false;
    if (this.m.can('nextRound') || this.m.can('finish')) {
      if (this.rounds.length >= SCORING.rounds) {
        if (!this.m.do('finish')) return false;
        return true;
      }
      if (!this.m.do('nextRound')) return false;
      this.#beginRound(); return true;
    }
    return false;
  }

  /* ------------------------------------------------------------------ per-frame */
  /** input: { thumbs: right hand shows a thumbs-up this frame, trackOk: the hand is tracked reliably, locationPick: fn }. */
  tick(now, input) {
    if (!this.active) return;
    const h = this.h, perm = this.m.perm.thumbs;
    // release tracking: needed so a held thumbs never repeats an action
    if (input.thumbs) h.offSince = null; else { h.offSince ??= now; if (now - h.offSince >= HOLD.releaseMs) h.needRelease = false; }
    // reveal timeline
    if (this.reveal?.phase === 'arc') {
      const k = (now - this.reveal.t0) / HOLD.arcMs; this.fx.arcT = Math.min(1, Math.max(0, k));
      if (k >= 1 + HOLD.settleMs / HOLD.arcMs && this.m.state === STATE.REVEALING) { this.reveal = null; this.fx.arcT = 1; this.m.do('revealDone'); }
    }
    if (!perm) { this.#resetHold(false); return; }
    if (h.kind) {                                         // a hold is running
      const dropped = !input.trackOk || (!input.thumbs && now - h.offSince > HOLD.graceMs);
      if (dropped) { this.#cancelHold(); return; }
      h.progress = Math.min(1, (now - h.t0) / HOLD.holdMs); this.ui.ring(h.progress, h.kind);
      if (h.progress >= 1) this.#complete();
      return;
    }
    if (input.thumbs && input.trackOk && !h.needRelease) {
      h.armSince ??= now;
      if (now - h.armSince >= HOLD.armMs) this.#beginHold(now, perm, input);
    } else h.armSince = null;
  }

  #beginHold(now, kind, input) {
    const h = this.h; h.armSince = null;
    if (kind === 'submit') { if (!this.#capture()) { h.needRelease = true; return; } this.m.do('beginConfirm'); }
    else if (kind === 'pick-location') {
      const g = this.cam.crosshair(); if (!g) { h.needRelease = true; this.ui.hint('Aim the crosshair at the Earth first.'); return; }
      this.guess = { lat: g.lat, lng: g.lng };          // reused as the pending pick; frozen below
      this.cam.lock(true);
    }
    h.kind = kind; h.t0 = now; h.progress = 0;
  }
  #cancelHold() {
    const kind = this.h.kind; this.#resetHold(false);
    if (kind === 'submit' && this.m.state === STATE.CONFIRMING) { this.m.do('cancelConfirm'); this.guess = null; this.cam.lock(false); }
    if (kind === 'pick-location') { this.guess = null; this.cam.lock(false); }
  }
  #complete() {
    const kind = this.h.kind;
    if (kind === 'submit') { this.#submit(); this.h.needRelease = true; }
    else if (kind === 'pick-location') {
      const g = this.guess; this.#resetHold(true); this.guess = null; this.cam.lock(false);
      this.start({ lat: g.lat, lng: g.lng, label: this.geoText(g.lat, g.lng) || 'the crosshair' });
    } else if (kind === 'next') { this.#resetHold(true); this.next(); }
    else if (kind === 'play-again') { this.#resetHold(true); this.playAgain(); }
  }
  #resetHold(needRelease) { const h = this.h; h.kind = null; h.t0 = null; h.armSince = null; h.progress = 0; if (needRelease) { h.needRelease = true; h.offSince = null; } this.ui.ring(0, null); }

  #onState(to, from, action) {
    // every entry into a state demands a fresh release: a thumbs-up held through a transition can never trigger the next action
    this.h.needRelease = true; this.h.offSince = null;
    if (to === STATE.GUESSING) { this.cam.lock(false); this.guess = null; this.error = null; }
    if (to === STATE.ROUND_RESULTS) this.cam.lock(false);
    if (to === STATE.FINAL) { this.cam.lock(false); this.#finalize(); }
    if (to === STATE.LOCATION) this.cam.lock(false);
    this.ui.show(to, this.#view());
  }
  #finalize() {
    const prev = this.store.get(); const isBest = !prev || this.total > prev.total;
    if (isBest) this.store.set({ total: this.total, at: new Date().toISOString() });
    this.final = { total: this.total, max: maxTotal(), rounds: this.rounds.slice(), best: isBest ? { total: this.total, at: new Date().toISOString() } : prev, isBest, previousBest: prev };
  }
  #view() {
    return { state: this.m.state, clues: this.clues(), round: this.round, rounds: this.rounds, total: this.total, error: this.error, loc: this.loc, final: this.final, notice: this.notice, best: this.store.get() };
  }
}

export { interpolate };
