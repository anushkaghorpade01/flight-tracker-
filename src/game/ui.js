import './game.css';
import { STATE } from './state.js';
import { SCORING, compass, maxTotal } from './scoring.js';

const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (v !== undefined && v !== null) e.setAttribute(k, v); }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
};
const add = (parent, ...kids) => { for (const k of kids.flat()) if (k != null && k !== false) parent.append(k); };   // DOM append() would print the word "null"
const fmt = (n) => Math.round(n).toLocaleString('en-US');
const km = (v) => `${fmt(v)} km`;
const place = (a) => [a.city, a.country].filter(Boolean).join(', ');
const airportLine = (a) => `${a.name || a.iata}${a.iata ? ` (${a.iata})` : ''}`;
export const fmtDate = (iso) => { try { return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }); } catch { return iso; } };

/**
 * Presentation for the game. Dynamic text always goes through textContent (createTextNode), never innerHTML. The only data it is
 * ever given about the current flight before submission is Game.clues(), so it cannot render a destination it was never handed.
 */
export class GameUI {
  constructor(actions) {
    this.a = actions; this.state = null; this.countRaf = 0; this.hintT = 0;
    this.root = el('div', { id: 'game', hidden: '' });
    this.question = el('div', { id: 'g-question' }); this.score = el('div', { id: 'g-score', class: 'glass' });
    this.clues = el('div', { id: 'g-clues', class: 'glass' }); this.hintEl = el('div', { id: 'g-hint' }); this.panel = el('div', { id: 'g-panel', class: 'glass' });
    this.bottom = el('div', { id: 'g-bottom' }, this.hintEl, this.panel);
    this.root.append(this.question, this.score, this.clues, this.bottom);
    this.ringEl = el('div', { id: 'g-ring' });
    this.ringEl.innerHTML = '<svg viewBox="0 0 84 84" width="84" height="84"><circle class="bg" cx="42" cy="42" r="36"/><circle class="fg" cx="42" cy="42" r="36" transform="rotate(-90 42 42)" stroke-dasharray="226.2" stroke-dashoffset="226.2"/></svg>';
    this.fg = this.ringEl.querySelector('.fg');
    this.fx = el('canvas', { id: 'g-fx', hidden: '' });
    this.modeBar = el('div', { id: 'g-mode', class: 'glass' },
      this.bExplore = el('button', { onclick: () => this.a.setMode('explore'), title: 'Explore the Earth freely' }, 'Explore'),
      this.bPlay = el('button', { onclick: () => this.a.setMode('play'), title: 'Where is this plane going?' }, 'Play'));
    document.body.append(this.fx, this.root, this.ringEl, this.modeBar);
    this.setModeButtons('explore');
    addEventListener('keydown', (e) => { if (e.code === 'Space' && this.state === STATE.GUESSING && e.target === document.body) { e.preventDefault(); this.a.submit(); } });
  }
  setModeButtons(m) { this.bExplore.classList.toggle('on', m === 'explore'); this.bPlay.classList.toggle('on', m === 'play'); }
  hide() { this.root.hidden = true; this.fx.hidden = true; this.ring(0, null); this.setModeButtons('explore'); this.state = null; }
  ringAt(x, y) { this.ringEl.style.transform = `translate(${x}px, ${y}px)`; }
  ring(p, kind) {
    this.ringEl.style.opacity = kind && p > 0 ? '1' : '0';
    this.fg.style.strokeDashoffset = String(226.2 * (1 - p));
  }
  hint(text, ms = 3500) { this.hintEl.textContent = text; clearTimeout(this.hintT); if (text) this.hintT = setTimeout(() => { this.hintEl.textContent = ''; }, ms); }
  #setHint(t) { clearTimeout(this.hintT); this.hintEl.textContent = t || ''; }

  show(state, v) {
    this.state = state; this.root.hidden = false; this.fx.hidden = false; this.setModeButtons('play'); cancelAnimationFrame(this.countRaf);
    const g = this.a;
    const scoreBox = () => { const prev = this.score.dataset.v; this.score.textContent = ''; const b = el('b', {}, fmt(v.total)); add(this.score, b, el('span', {}, `ROUND ${Math.min(v.rounds.length + (state === STATE.ROUND_RESULTS || state === STATE.FINAL ? 0 : 1), SCORING.rounds)} / ${SCORING.rounds}`)); if (prev !== undefined && +prev !== v.total) b.classList.add('bump'); this.score.dataset.v = String(v.total); };
    this.panel.textContent = ''; this.question.textContent = ''; this.clues.hidden = true; this.#setHint('');
    this.score.hidden = state === STATE.LOCATION || state === STATE.FINAL;
    if (!this.score.hidden) scoreBox();
    const P = this.panel;
    if (state === STATE.LOCATION) {
      add(this.question, 'Where are you?', el('small', {}, 'Pick a start point, then a nearby flight will be found'));
      if (v.error) add(P, el('div', { class: 'err' }, v.error.message), el('div', { class: 'sub' }, 'No live flight with a verified route was found near that spot. Try again, or pick a place under busy airspace (near a large airport).'),
        el('div', { class: 'row' }, el('button', { class: 'primary', onclick: () => g.retry() }, 'Try again')));
      const input = this.search = el('input', { id: 'g-search', type: 'search', placeholder: 'Search a city…', autocomplete: 'off', 'aria-label': 'Search a city' });
      const list = this.results = el('ul', { id: 'g-results' });
      input.addEventListener('input', () => { const r = g.search(input.value); this.#renderResults(list, r); });
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { const r = g.search(input.value); if (r[0]) g.pick(r[0]); } e.stopPropagation(); });
      add(P, el('div', { class: 'row', style: 'margin:0 0 8px' }, el('button', { class: 'primary', onclick: (e) => g.useMyLocation(e.target) }, 'Use my location')), input, list);
      this.#setHint(document.body.classList.contains('no-cv') ? '…or drag the Earth to aim the crosshair' : '…or aim the crosshair and hold a right-hand thumbs-up for one second');
    } else if (state === STATE.FINDING) {
      add(this.question, 'Finding a flight…');
      this.findingEl = el('div', { class: 'sub' }, 'Looking for a flight near you…'); add(P, this.findingEl);
    } else if (state === STATE.GUESSING || state === STATE.CONFIRMING) {
      this.#renderClues(v.clues);
      add(this.question, 'Where is this plane going?', el('small', {}, 'Aim the crosshair at your guess'));
      add(P, el('div', { class: 'row', style: 'margin:0' }, el('button', { class: 'primary', onclick: () => g.submit() }, 'Submit guess')));
      this.#setHint(state === STATE.CONFIRMING ? 'Hold still…' : document.body.classList.contains('no-cv') ? 'Drag the Earth to aim the crosshair, pinch to zoom, then tap Submit guess' : 'Hold a right-hand thumbs-up for 1 s to lock in (or press Space)');
    } else if (state === STATE.REVEALING) {
      this.#renderClues(v.clues, true);
      add(this.question, 'Revealing…');
      P.hidden = true;
    } else if (state === STATE.ROUND_RESULTS) {
      this.#renderClues(v.clues, true);
      this.#renderResult(v);
    } else if (state === STATE.FINAL) {
      this.#renderFinal(v);
    }
    P.hidden = state === STATE.REVEALING;
  }

  #renderResults(list, items) {
    list.textContent = '';
    for (const it of items) list.append(el('li', { onclick: () => this.a.pick(it) }, it.name, el('small', {}, [it.state, it.country].filter(Boolean).join(', '))));
  }
  finding(p) { if (this.findingEl) this.findingEl.textContent = p.message; }

  #renderClues(c, revealed = false) {
    if (!c) return;
    const k = this.clues; k.hidden = false; k.textContent = '';
    const tag = { live: 'LIVE', recorded: 'RECORDED', demo: 'DEMO · SIMULATED' }[c.mode] || String(c.mode).toUpperCase();
    const row = (a, b) => b == null || b === '' ? null : el('div', { class: 'row' }, el('span', {}, a), el('span', {}, b));
    add(k, el('div', { class: `tag ${c.mode}`, title: c.mode === 'recorded' ? `Captured ${fmtDate(c.capturedAt)}` : '' }, tag),
      el('div', { class: 'title' }, [c.airline, c.flightNumber].filter(Boolean).join(' · ') || 'Unidentified flight'),
      row('Aircraft', c.aircraft), row('Altitude', c.altitudeFt != null ? `${fmt(c.altitudeFt)} ft` : null),
      row('Speed', c.groundSpeedKt != null ? `${fmt(c.groundSpeedKt)} kt` : null),
      row('Heading', c.headingDeg != null ? `${Math.round(c.headingDeg)}° ${compass(c.headingDeg)}` : null),
      row('Over', c.location),
      c.mode === 'recorded' ? el('div', { class: 'note' }, `Recorded ${fmtDate(c.capturedAt)} — not happening now.`) : null,
      c.notice ? el('div', { class: 'note' }, c.notice) : null,
      c.attribution?.length ? el('div', { class: 'note', style: 'font-size:9px;opacity:.5' }, [].concat(c.attribution).join(' · ')) : null);
  }

  revealing() {}
  /** Origin and destination appear as the route is drawn (still no results buttons until the animation finishes). */
  revealed({ flight, result }) { this.question.textContent = ''; add(this.question, `${place(flight.destination)}`, el('small', {}, `${airportLine(flight.destination)}`)); }

  #renderResult(v) {
    const r = v.rounds[v.rounds.length - 1], f = r.flight, P = this.panel;
    add(this.question, el('span', {}, `${f.origin ? place(f.origin) : 'Origin unknown'} → ${place(f.destination)}`), el('small', {}, `${f.origin ? airportLine(f.origin) + ' → ' : ''}${airportLine(f.destination)}`));
    const pts = el('div', { class: 'pts' }, '0');
    add(P, el('div', { class: 'sub' }, r.distanceKm < SCORING.fullRadiusKm ? 'Bullseye — within the destination airport zone' : `Your guess was ${km(r.distanceKm)} from ${f.destination.iata || 'the destination'}`),
      pts, el('div', { class: 'sub' }, `+${fmt(r.points)} of ${fmt(SCORING.maxPoints)} · total ${fmt(v.total)}`),
      el('div', { class: 'legend' }, el('span', {}, el('i', { style: 'background:#ffd479' }), 'Destination'), el('span', {}, el('i', { style: 'background:#7fd4ff' }), 'Your guess'), f.origin ? el('span', {}, el('i', { style: 'background:#fff' }), 'Origin') : null),
      f.routeCheck ? el('div', { class: 'sub', style: 'font-size:10px;opacity:.5' }, `${f.callsign} · route from ${f.source?.route || 'unknown'} · aircraft ${Math.round(f.routeCheck.crossTrackKm)} km off that line, ${Math.round(f.routeCheck.fractionAlong * 100)}% along`) : null,
      el('div', { class: 'sub', style: 'margin-top:4px;opacity:.55' }, f.origin ? 'Route line is illustrative (great circle), not the exact flown path.' : ''));
    const last = v.rounds.length >= SCORING.rounds;
    add(P, el('div', { class: 'row' }, el('button', { class: 'primary', onclick: () => this.a.next() }, last ? 'See final results' : 'Next flight')));
    this.#setHint(last ? 'Thumbs-up (1 s) for final results' : 'Thumbs-up (1 s) for the next flight');
    const t0 = performance.now(), target = r.points, step = (now) => { const k = Math.min(1, (now - t0) / 900), e = 1 - Math.pow(1 - k, 3); pts.textContent = fmt(target * e); if (k < 1) this.countRaf = requestAnimationFrame(step); };
    this.countRaf = requestAnimationFrame(step);
  }

  #renderFinal(v) {
    const f = v.final, P = this.panel; add(this.question, 'Final results');
    const rows = el('div', { id: 'g-final' }, f.rounds.map((r) => el('div', { class: 'r' }, el('span', {}, r.n), el('span', {}, `${place(r.flight.destination)} (${r.flight.destination.iata || '—'})`), el('span', {}, km(r.distanceKm)), el('span', {}, fmt(r.points)))));
    add(P, el('div', { class: 'big' }, `${fmt(f.total)} `, el('small', { style: 'font-size:14px;font-weight:400;opacity:.7' }, `/ ${fmt(f.max)}`)),
      el('div', { class: 'sub', style: 'text-align:center' }, f.isBest ? '★ New personal best!' : `Personal best: ${fmt(f.best.total)}`), rows,
      el('div', { class: 'row' }, el('button', { class: 'primary', onclick: () => this.a.playAgain() }, 'Play again'), el('button', { onclick: () => this.a.setMode('explore') }, 'Back to Explore')));
    this.#setHint('Thumbs-up (1 s) to play again');
  }
}
