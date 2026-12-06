'use strict';
/**
 * Yield-to-maturity solver (FR-07).
 *
 * Solves  Σ CF_i · (1 + y/f)^-(f·t_i) = targetDirty  for y.
 *
 * Method: safeguarded Newton–Raphson. Price is monotonically non-increasing in
 * y for non-negative cash flows, so a bracket [lo, hi] with g(lo) ≥ 0 ≥ g(hi)
 * always contains the root. Each Newton step that leaves the bracket (or fails
 * to shrink |g|) is replaced by a bisection step, so convergence is guaranteed
 * and typically quadratic (≈4–6 iterations).
 *
 * Trade-off: the iteration runs in IEEE-754 doubles for speed (hundreds of
 * evaluations of fractional powers in decimal.js would dominate batch time).
 * The returned yield is then re-priced in 34-digit Decimal and the residual is
 * reported, so the accuracy of the answer is verified rather than assumed.
 */
const { NumericalError } = require('./errors');

const Y_MIN = -0.49; // keeps 1 + y/f > 0 for every supported frequency
const Y_MAX = 2.0;
const MAX_ITER = 200;

function makeFunctions(plan, frequency, target) {
  const amounts = plan.map((p) => p.amount.toNumber());
  const exps = plan.map((p) => p.t.mul(frequency).toNumber());
  const g = (y) => {
    const b = 1 + y / frequency;
    let s = 0;
    for (let i = 0; i < amounts.length; i += 1) s += amounts[i] * b ** -exps[i];
    return s - target;
  };
  const dg = (y) => {
    const b = 1 + y / frequency;
    let s = 0;
    for (let i = 0; i < amounts.length; i += 1) s -= (amounts[i] * exps[i] * b ** (-exps[i] - 1)) / frequency;
    return s;
  };
  return { g, dg };
}

/**
 * @param plan       discount plan from pricing.buildDiscountPlan
 * @param frequency  compounding frequency (= coupon frequency)
 * @param targetDirty dirty value (currency, on face) to match — Decimal or number
 * @param guess      starting yield (e.g. coupon rate)
 * @returns {{ yield: number, iterations: number, method: string }}
 */
function solveYield(plan, frequency, targetDirty, guess = 0.05) {
  const target = typeof targetDirty === 'number' ? targetDirty : targetDirty.toNumber();
  if (!(target > 0)) throw new NumericalError('Target price must be positive');
  const { g, dg } = makeFunctions(plan, frequency, target);
  const tol = 1e-13 * Math.max(1, target);

  let lo = Y_MIN;
  let hi = Y_MAX;
  const gLo = g(lo);
  const gHi = g(hi);
  if (gLo < 0 || gHi > 0) {
    throw new NumericalError(
      `Price is outside the solvable range: implied yield would be outside [${Y_MIN * 100}%, ${Y_MAX * 100}%]`,
    );
  }

  let y = Math.min(Math.max(guess, lo), hi);
  let gy = g(y);
  let bisections = 0;
  for (let iter = 1; iter <= MAX_ITER; iter += 1) {
    if (Math.abs(gy) <= tol) return { yield: y, iterations: iter - 1, bisections };
    if (gy > 0) lo = y;
    else hi = y;

    const slope = dg(y);
    let next = slope !== 0 ? y - gy / slope : NaN;
    if (!(next > lo && next < hi)) {
      next = 0.5 * (lo + hi);
      bisections += 1;
    }
    const gNext = g(next);
    if (Math.abs(gNext) > 0.5 * Math.abs(gy) && Math.abs(next - y) > 1e-12) {
      // Newton made poor progress: bisect the (now smaller) bracket instead.
      const mid = 0.5 * (lo + hi);
      const gMid = g(mid);
      if (Math.abs(gMid) < Math.abs(gNext)) {
        y = mid;
        gy = gMid;
        bisections += 1;
        continue;
      }
    }
    if (Math.abs(next - y) < 1e-15) return { yield: next, iterations: iter, bisections };
    y = next;
    gy = gNext;
  }
  throw new NumericalError(`Yield solver did not converge in ${MAX_ITER} iterations`);
}

module.exports = { solveYield, Y_MIN, Y_MAX };
