// filters.js — One Euro filter for smoothing the fingertip position.
//
// Why One Euro instead of a plain moving average?
//   A moving average is either smooth-but-laggy or snappy-but-jittery.
//   The One Euro filter adapts: when your finger is nearly still it smooths
//   heavily (kills jitter), and when it moves fast it smooths less (kills lag).
//   Paper: Casiez et al., "1€ Filter", CHI 2012.
//
//   minCutoff — lower = smoother when still (more lag at slow speeds)
//   beta      — higher = less lag when moving fast
//   dCutoff   — smoothing applied to the speed estimate itself

function alpha(cutoff, dt) {
  const tau = 1 / (2 * Math.PI * cutoff);
  return 1 / (1 + tau / dt);
}

class OneEuro1D {
  constructor(minCutoff, beta, dCutoff) {
    Object.assign(this, { minCutoff, beta, dCutoff });
    this.reset();
  }

  reset() {
    this.x = null; // last filtered value
    this.dx = 0; // last filtered speed
    this.t = null;
  }

  filter(value, tMs) {
    if (this.x === null) {
      this.x = value;
      this.t = tMs;
      return value;
    }
    const dt = Math.max((tMs - this.t) / 1000, 1e-3);
    this.t = tMs;

    // 1. Estimate and smooth the speed.
    const rawDx = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (rawDx - this.dx);

    // 2. Faster movement => higher cutoff => less smoothing.
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}

/** Smooths a 2D point (pixel coordinates). */
export class OneEuroFilter2D {
  constructor({ minCutoff = 1.2, beta = 0.01, dCutoff = 1.0 } = {}) {
    this.fx = new OneEuro1D(minCutoff, beta, dCutoff);
    this.fy = new OneEuro1D(minCutoff, beta, dCutoff);
  }

  filter(x, y, tMs) {
    return { x: this.fx.filter(x, tMs), y: this.fy.filter(y, tMs) };
  }

  reset() {
    this.fx.reset();
    this.fy.reset();
  }
}
