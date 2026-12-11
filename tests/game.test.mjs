import test from 'node:test';
import assert from 'node:assert/strict';
import { Game, HOLD } from '../src/game/game.js';
import { GameMachine, STATE } from '../src/game/state.js';
import { SCORING, haversineKm, scoreForDistance, maxTotal } from '../src/game/scoring.js';

const AP = (iata, city, lat, lng) => ({ iata, icao: 'K' + iata, name: city + ' Intl', city, country: 'Testland', countryCode: 'TL', lat, lng });
const DEST = [AP('JFK', 'New York', 40.64, -73.78), AP('LAX', 'Los Angeles', 33.94, -118.41), AP('ORD', 'Chicago', 41.98, -87.9), AP('ATL', 'Atlanta', 33.64, -84.43), AP('DFW', 'Dallas', 32.9, -97.04), AP('SEA', 'Seattle', 47.45, -122.3)];
const mkFlight = (i) => ({ id: 'f' + i, kind: 'live', capturedAt: '2026-01-01T00:00:00Z', callsign: 'TST' + i, flightNumber: 'TS' + i, airline: { name: 'Test Air' }, aircraft: { icaoType: 'B738' },
  position: { lat: 41, lng: -87 }, altitudeFt: 35000, groundSpeedKt: 450, headingDeg: 90, origin: AP('BOS', 'Boston', 42.36, -71.0), destination: DEST[i % DEST.length] });

function rig({ findDelay = 0, fail = null } = {}) {
  let t = 1000, n = 0; const log = []; const hold = { thumbs: false, trackOk: true };
  const ui = { show: (s, v) => log.push(['show', s, JSON.stringify(v.clues)]), hide() {}, finding() {}, hint() {}, ring: (p, k) => { ui.lastRing = [p, k]; }, revealing() {}, revealed() {} };
  const cam = { locked: false, frame: async () => {}, crosshair: () => ({ lat: 40, lng: -90 }), lock(on) { this.locked = on; }, cancel() {} };
  const flights = { calls: [], async findFlight(o) { this.calls.push(o); if (findDelay) await new Promise((r) => setTimeout(r, findDelay)); if (fail) throw fail; const f = mkFlight(n++); return { flight: f, mode: 'live', notice: null, radiusKm: 60 }; } };
  const store = { v: null, get() { return this.v; }, set(v) { this.v = v; } };
  const g = new Game({ flights, cam, ui, store, now: () => t });
  const step = (ms, thumbs = hold.thumbs, trackOk = hold.trackOk) => { for (let k = 0; k < ms; k += 33) { t += 33; g.tick(t, { thumbs, trackOk }); } };
  const settle = () => new Promise((r) => setTimeout(r, 5));
  return { g, cam, ui, flights, store, step, settle, log, time: () => t };
}
async function toGuessing(r) { r.g.enter(); r.g.start({ lat: 41, lng: -87, label: 'x' }); await r.settle(); assert.equal(r.g.state, STATE.GUESSING); r.step(HOLD.releaseMs + 100, false); }

test('scoring: haversine, full radius, curve monotonic, bounds', () => {
  assert.ok(Math.abs(haversineKm(51.47, -0.4543, 40.6413, -73.7781) - 5540) < 10);
  assert.equal(scoreForDistance(0), 5000); assert.equal(scoreForDistance(25), 5000); assert.ok(scoreForDistance(26) < 5000);
  let prev = 5001; for (const d of [26, 100, 400, 1000, 3000, 8000, 20000]) { const s = scoreForDistance(d); assert.ok(s <= prev); prev = s; }
  assert.ok(scoreForDistance(20000) < 5); assert.equal(maxTotal(), 25000); assert.equal(scoreForDistance(NaN), 0);
});

test('state machine rejects illegal actions', () => {
  const m = new GameMachine();
  assert.equal(m.do('submit'), false); assert.equal(m.do('nextRound'), false); assert.equal(m.do('chooseLocation'), true);
  assert.equal(m.do('chooseLocation'), false); assert.equal(m.state, STATE.FINDING);
  assert.equal(m.do('beginConfirm'), false); m.do('flightFound'); assert.equal(m.do('submit'), false); assert.equal(m.do('beginConfirm'), true);
  assert.equal(m.do('revealDone'), false); assert.equal(m.do('submit'), true); assert.equal(m.do('submit'), false);
});

test('clues never contain origin or destination', async () => {
  const r = rig(); await toGuessing(r);
  const dump = JSON.stringify(r.g.clues()) + r.log.map((l) => l[2]).join('');
  const f = r.g.round.flight;
  for (const s of [f.destination.iata, f.destination.city, f.destination.name, f.origin.iata, f.origin.city, 'Testland']) assert.ok(!dump.includes(s), 'leak: ' + s);
});

test('thumbs-up held 1 s submits once; ring progresses; coordinates come from the crosshair', async () => {
  const r = rig(); await toGuessing(r);
  r.step(HOLD.armMs + 66, true); assert.equal(r.g.state, STATE.CONFIRMING); assert.ok(r.cam.locked);
  r.cam.crosshair = () => ({ lat: 0, lng: 0 });                 // moving the crosshair after capture must not matter
  r.step(500, true); assert.ok(r.ui.lastRing[0] > 0.3 && r.ui.lastRing[0] < 1);
  r.step(600, true); assert.equal(r.g.state, STATE.REVEALING);
  assert.deepEqual(r.g.rounds[0].guess, { lat: 40, lng: -90 }); assert.equal(r.g.rounds.length, 1);
  const pts = r.g.total; r.step(2000, true); assert.equal(r.g.rounds.length, 1); assert.equal(r.g.total, pts);
});

test('released early cancels and resets; tracking loss cancels; can retry', async () => {
  const r = rig(); await toGuessing(r);
  r.step(HOLD.armMs + 66, true); r.step(400, true); assert.equal(r.g.state, STATE.CONFIRMING);
  r.step(200, false); assert.equal(r.g.state, STATE.GUESSING); assert.equal(r.ui.lastRing[1], null); assert.equal(r.cam.locked, false);
  r.step(500, false); r.step(HOLD.armMs + 66, true); assert.equal(r.g.state, STATE.CONFIRMING);
  r.step(300, true, false); assert.equal(r.g.state, STATE.GUESSING);            // tracking unreliable
  r.step(500, false);
});

test('a single dropped frame inside the hold is tolerated', async () => {
  const r = rig(); await toGuessing(r);
  r.step(HOLD.armMs + 66, true); r.step(400, true); r.step(33, false); r.step(300, true);
  assert.equal(r.g.state, STATE.CONFIRMING); r.step(500, true); assert.equal(r.g.state, STATE.REVEALING);
});

test('no confirmation unless the thumbs was released first (held through a transition)', async () => {
  const r = rig(); r.g.enter(); r.g.start({ lat: 41, lng: -87 }); r.step(2000, true); await r.settle();   // thumbs held while the plane is found
  r.step(3000, true); assert.equal(r.g.state, STATE.GUESSING);
  r.step(HOLD.releaseMs + 100, false); r.step(HOLD.armMs + 66, true); assert.equal(r.g.state, STATE.CONFIRMING);
});

test('button / Space fallback scores once and cannot double-submit', async () => {
  const r = rig(); await toGuessing(r);
  assert.equal(r.g.submitNow(), true); assert.equal(r.g.submitNow(), false); assert.equal(r.g.rounds.length, 1); assert.equal(r.g.state, STATE.REVEALING);
});

async function finishReveal(r) { r.step(HOLD.arcMs + HOLD.settleMs + 500, false); await r.settle(); r.step(100, false); }

test('full five-round game; next only by button or a fresh deliberate thumbs-up; final screen and personal best', async () => {
  const r = rig(); await toGuessing(r);
  const dests = [];
  for (let round = 1; round <= 5; round++) {
    assert.equal(r.g.state, STATE.GUESSING); assert.equal(r.g.round.n, round);
    dests.push(r.g.round.flight.destination.iata); r.step(HOLD.releaseMs + 100, false);
    r.cam.crosshair = () => ({ lat: r.g.round.flight.destination.lat, lng: r.g.round.flight.destination.lng });   // a perfect guess
    r.step(HOLD.armMs + 66, true); r.step(HOLD.holdMs + 100, true);
    assert.equal(r.g.state, STATE.REVEALING);
    r.step(HOLD.cameraMs, true); await r.settle(); r.step(HOLD.arcMs + HOLD.settleMs + 300, true); await r.settle();
    r.step(100, true);
    assert.equal(r.g.state, STATE.ROUND_RESULTS);
    assert.equal(r.g.total, 5000 * round);
    r.step(3000, true); assert.equal(r.g.state, STATE.ROUND_RESULTS, 'held thumbs must never auto-advance');
    if (round === 5) break;
    if (round % 2) { r.step(HOLD.releaseMs + 100, false); r.step(HOLD.armMs + 66, true); r.step(HOLD.holdMs + 100, true); await r.settle(); }   // deliberate thumbs-up
    else { r.g.next(); await r.settle(); }
    r.step(HOLD.releaseMs + 100, false);
  }
  assert.equal(new Set(dests).size, 5, 'a different flight each round'); assert.equal(r.flights.calls.at(-1).exclude.size >= 4, true);
  r.step(HOLD.releaseMs + 100, false); assert.equal(r.g.next(), true); assert.equal(r.g.state, STATE.FINAL);
  assert.equal(r.g.final.total, 25000); assert.equal(r.g.final.rounds.length, 5); assert.equal(r.store.v.total, 25000);
  assert.equal(r.g.next(), false);
});

test('stale flight response after exit is ignored; failed lookup returns to location without crashing', async () => {
  const r = rig({ findDelay: 30 }); r.g.enter(); r.g.start({ lat: 1, lng: 1 }); r.g.exit(); await new Promise((x) => setTimeout(x, 60));
  assert.equal(r.g.state, STATE.LOCATION); assert.equal(r.g.round, null);
  const f = rig({ fail: Object.assign(new Error('nothing'), { code: 'no-flight' }) }); f.g.enter(); f.g.start({ lat: 1, lng: 1 }); await f.settle();
  assert.equal(f.g.state, STATE.LOCATION); assert.equal(f.g.error.code, 'no-flight');
  assert.equal(f.g.retry(), true);
});

test('crosshair off the Earth: no capture, no state change', async () => {
  const r = rig(); await toGuessing(r); r.cam.crosshair = () => null;
  r.step(1500, true); assert.equal(r.g.state, STATE.GUESSING); assert.equal(r.g.submitNow(), false);
});

test('location pick by thumbs-up starts a game; hold cancels cleanly', async () => {
  const r = rig(); r.g.enter(); r.step(HOLD.releaseMs + 50, false);
  r.step(HOLD.armMs + 66, true); r.step(300, true); r.step(200, false); assert.equal(r.g.state, STATE.LOCATION); assert.equal(r.cam.locked, false);
  r.step(HOLD.releaseMs + 50, false); r.step(HOLD.armMs + 66, true); r.step(HOLD.holdMs + 100, true); await r.settle();
  assert.equal(r.g.state, STATE.GUESSING); assert.equal(r.g.loc.lat, 40);
});
