// One Euro filter: low jitter when slow, low lag when fast.
class LowPass {
  constructor() { this.y = null; }
  filter(x, a) { this.y = this.y === null ? x : a * x + (1 - a) * this.y; return this.y; }
}
const alpha = (cutoff, dt) => { const tau = 1 / (2 * Math.PI * cutoff); return 1 / (1 + tau / dt); };

export class OneEuro {
  constructor({ minCutoff = 1, beta = 0, dCutoff = 1 } = {}) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }
  reset() { this.x = new LowPass(); this.dx = new LowPass(); this.last = null; this.t = null; }
  filter(v, tMs) {
    const t = tMs / 1000;
    if (this.t === null) { this.t = t; this.last = v; return this.x.filter(v, 1); }
    const dt = Math.max(t - this.t, 1e-3);
    this.t = t;
    const d = (v - this.last) / dt;
    this.last = v;
    const edx = this.dx.filter(d, alpha(this.dCutoff, dt));
    const cutoff = this.minCutoff + this.beta * Math.abs(edx);
    return this.x.filter(v, alpha(cutoff, dt));
  }
}
