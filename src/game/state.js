/**
 * Game state machine. Pure: no DOM, no camera, no gestures, no network. The game controller (game.js) drives it and everything
 * else (UI, camera, gesture input) reads it. Illegal actions are rejected (returns false) instead of throwing, which is what
 * prevents duplicate submissions, skipped rounds and activation from the wrong state.
 */
export const STATE = Object.freeze({
  LOCATION: 'location',          // choosing where the player is
  FINDING: 'finding',            // looking up a flight (async)
  GUESSING: 'guessing',          // plane shown; player navigates and aims the crosshair
  CONFIRMING: 'confirming',      // thumbs-up held: Earth frozen, ring filling
  REVEALING: 'revealing',        // camera + route animation; input locked
  ROUND_RESULTS: 'round-results',
  FINAL: 'final',
});

// action -> { from state: to state }
const TRANSITIONS = {
  chooseLocation: { [STATE.LOCATION]: STATE.FINDING },
  flightFound: { [STATE.FINDING]: STATE.GUESSING },
  findFailed: { [STATE.FINDING]: STATE.LOCATION },
  beginConfirm: { [STATE.GUESSING]: STATE.CONFIRMING },
  cancelConfirm: { [STATE.CONFIRMING]: STATE.GUESSING },
  submit: { [STATE.CONFIRMING]: STATE.REVEALING },
  revealDone: { [STATE.REVEALING]: STATE.ROUND_RESULTS },
  nextRound: { [STATE.ROUND_RESULTS]: STATE.FINDING },
  finish: { [STATE.ROUND_RESULTS]: STATE.FINAL },
  playAgain: { [STATE.FINAL]: STATE.FINDING },
  reset: Object.fromEntries(Object.values(STATE).map((s) => [s, STATE.LOCATION])),
};

/** What each state permits. `nav`: the player's hands may move the Earth; `thumbs`: what a thumbs-up hold does there. */
export const PERMISSIONS = {
  [STATE.LOCATION]: { nav: true, thumbs: 'pick-location', crosshair: true },
  [STATE.FINDING]: { nav: false, thumbs: null, crosshair: false },
  [STATE.GUESSING]: { nav: true, thumbs: 'submit', crosshair: true },
  [STATE.CONFIRMING]: { nav: false, thumbs: 'submit', crosshair: true },
  [STATE.REVEALING]: { nav: false, thumbs: null, crosshair: false },
  [STATE.ROUND_RESULTS]: { nav: true, thumbs: 'next', crosshair: false },
  [STATE.FINAL]: { nav: true, thumbs: 'play-again', crosshair: false },
};

export class GameMachine {
  constructor() { this.state = STATE.LOCATION; this.listeners = new Set(); this.history = []; }
  can(action) { return !!TRANSITIONS[action]?.[this.state]; }
  /** Apply an action; returns true if it was legal in the current state. */
  do(action, payload) {
    const to = TRANSITIONS[action]?.[this.state];
    if (!to) return false;
    const from = this.state;
    this.state = to;
    this.history.push(`${from}>${action}>${to}`); if (this.history.length > 50) this.history.shift();
    for (const l of this.listeners) l(to, from, action, payload);
    return true;
  }
  on(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  get perm() { return PERMISSIONS[this.state]; }
}
