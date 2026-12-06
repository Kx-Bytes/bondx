'use strict';
/**
 * Treasury-curve discounting with a credit spread.
 *
 * Model (deliberately simple, stated in SUBMISSION.md as an approximation):
 *  - Input: Treasury par yields by tenor (bond-equivalent, semi-annual).
 *  - Rate for time t: linear interpolation in tenor; flat extrapolation beyond
 *    the shortest / longest tenor.
 *  - DF(t) = (1 + (r(t) + s) / 2) ^ (-2t),  t = ACT/365F from settlement.
 *  - Par yields are used as if they were zero rates. This ignores the coupon
 *    effect (bootstrapping a zero curve is the documented upgrade path).
 */
const { D, ZERO, ONE, HUNDRED } = require('./decimal');
const { MarketDataError } = require('./errors');

const BPS = new D('0.0001');

/** Create a validated curve. points: [{ tenorYears, rate }] with decimal rates (0.045 = 4.5%). */
function createCurve({ curveDate, source, points }) {
  if (!Array.isArray(points) || points.length < 2) {
    throw new MarketDataError('A curve needs at least two valid tenor points');
  }
  const clean = points
    .map((p) => ({ tenorYears: new D(p.tenorYears), rate: new D(p.rate) }))
    .filter((p) => p.tenorYears.gt(0))
    .sort((a, b) => a.tenorYears.cmp(b.tenorYears));
  for (let i = 1; i < clean.length; i += 1) {
    if (clean[i].tenorYears.eq(clean[i - 1].tenorYears)) throw new MarketDataError('Duplicate curve tenor');
  }
  if (clean.length < 2) throw new MarketDataError('A curve needs at least two valid tenor points');
  return Object.freeze({ curveDate, source, points: Object.freeze(clean) });
}

function interpolateRate(curve, t) {
  const pts = curve.points;
  const tt = new D(t);
  if (tt.lte(pts[0].tenorYears)) return pts[0].rate;
  const lastPt = pts[pts.length - 1];
  if (tt.gte(lastPt.tenorYears)) return lastPt.rate;
  for (let i = 1; i < pts.length; i += 1) {
    const a = pts[i - 1];
    const b = pts[i];
    if (tt.lte(b.tenorYears)) {
      const w = tt.sub(a.tenorYears).div(b.tenorYears.sub(a.tenorYears));
      return a.rate.add(b.rate.sub(a.rate).mul(w));
    }
  }
  return lastPt.rate; // unreachable
}

/** Times from settlement on ACT/365F, independent of the bond's own day count. */
function curveTimes(plan, settlement) {
  return plan.map((p) => new D(p.date - settlement).div(365));
}

/**
 * Precision trade-off (documented in SUBMISSION.md §7): every curve discount
 * factor is a fractional power of a *different* interpolated rate, so the
 * memoisation used for yield pricing cannot apply, and 34-digit decimal powers
 * (~100 µs each) made long monthly bonds exceed the 100 ms budget (9 curve
 * passes × 360 flows). The power is therefore evaluated in IEEE-754 double
 * (relative error ~1e-16, i.e. 12+ orders finer than the 2-dp percent market
 * input) and converted to Decimal; interpolation, cash flows, accrued interest
 * and all aggregation stay in decimal. V8's Math.pow is deterministic.
 */
function curveDiscountFactors(curve, times, spread) {
  return times.map((t) => {
    const r = interpolateRate(curve, t).add(spread);
    const base = ONE.add(r.div(2));
    if (base.lte(0)) throw new MarketDataError('Curve rate plus spread is too negative to discount');
    return new D(base.toNumber() ** (-2 * t.toNumber()));
  });
}

/** Dirty PV on face for a parallel spread (decimal, 0.01 = 100 bp). */
function dirtyValueOnCurve(curve, plan, settlement, spread) {
  const times = curveTimes(plan, settlement);
  const dfs = curveDiscountFactors(curve, times, new D(spread));
  return {
    pv: plan.reduce((acc, p, i) => acc.add(p.amount.mul(dfs[i])), ZERO),
    dfs,
    times,
    rates: times.map((t) => interpolateRate(curve, t)),
  };
}

/** Effective duration / convexity by ±1bp parallel bumps of the spread. */
function effectiveRisk(curve, plan, settlement, spread, faceValue, basePv) {
  const s = new D(spread);
  const p0 = basePv || dirtyValueOnCurve(curve, plan, settlement, s).pv;
  const pUp = dirtyValueOnCurve(curve, plan, settlement, s.add(BPS)).pv;
  const pDn = dirtyValueOnCurve(curve, plan, settlement, s.sub(BPS)).pv;
  const effectiveDuration = pDn.sub(pUp).div(p0.mul(BPS).mul(2));
  const effectiveConvexity = pDn.add(pUp).sub(p0.mul(2)).div(p0.mul(BPS.pow(2)));
  const dv01Per100 = pDn.sub(pUp).div(2).div(faceValue).mul(HUNDRED);
  return { effectiveDuration, effectiveConvexity, dv01Per100 };
}

/**
 * Solve the parallel spread that reproduces a dirty value (used to compare
 * observed market prices with the curve). Bisection in doubles over ±50%.
 */
function solveSpread(curve, plan, settlement, targetDirty) {
  const target = new D(targetDirty).toNumber();
  const times = curveTimes(plan, settlement).map((t) => t.toNumber());
  const rates = times.map((t) => interpolateRate(curve, t).toNumber());
  const amounts = plan.map((p) => p.amount.toNumber());
  const f = (s) => amounts.reduce((acc, a, i) => acc + a * (1 + (rates[i] + s) / 2) ** (-2 * times[i]), 0) - target;
  let lo = -0.5;
  let hi = 0.5;
  if (f(lo) < 0 || f(hi) > 0) throw new MarketDataError('Implied spread is outside ±5000 bp');
  for (let i = 0; i < 200 && hi - lo > 1e-14; i += 1) {
    const mid = 0.5 * (lo + hi);
    if (f(mid) > 0) lo = mid;
    else hi = mid;
  }
  return 0.5 * (lo + hi);
}

module.exports = { createCurve, interpolateRate, dirtyValueOnCurve, effectiveRisk, solveSpread, BPS };
