'use strict';
/**
 * Yield-based discounted-cash-flow pricing and analytic risk (FR-05, FR-06, FR-08).
 *
 * Discounting convention (street convention, identical to QuantLib's
 * CashFlows::npv with a Compounded InterestRate at the coupon frequency):
 *
 *   DF_i = (1 + y/f) ^ -(f · t_i)
 *
 * where t_i is the "stepwise" time to cash flow i: the sum of day-count year
 * fractions of each segment [previous date, payment date], each measured inside
 * its own coupon reference period. Under ACT/ACT (ICMA) this reduces to
 * f · t_i = w + k (w = remaining fraction of the current period, k = 0,1,2,…).
 *
 * All values here are Decimals; nothing is rounded.
 */
const { D, ZERO, ONE, HUNDRED } = require('./decimal');
const { getDayCount } = require('./daycount');
const { contextFor } = require('./cashflows');

/**
 * Build the list of future cash flows with their discount times.
 * Cash flows paid ON the settlement date are excluded (already settled).
 */
function buildDiscountPlan(bond, coupons, principal, settlement) {
  const dc = getDayCount(bond.dayCount);
  const plan = [];
  let lastDate = settlement;
  let t = ZERO;

  for (const c of coupons) {
    if (c.paymentDate <= settlement) continue;
    const ctx = contextFor(c, bond.frequency);
    const dt =
      lastDate !== c.accrualStart && lastDate > c.accrualStart
        ? dc.yearFraction(c.accrualStart, c.paymentDate, ctx).sub(dc.yearFraction(c.accrualStart, lastDate, ctx))
        : dc.yearFraction(lastDate, c.paymentDate, ctx);
    t = t.add(dt);
    plan.push({ date: c.paymentDate, coupon: c.amount, principal: ZERO, amount: c.amount, t });
    lastDate = c.paymentDate;
  }
  // Principal is paid with the final coupon, so it shares that entry's time.
  const last = plan[plan.length - 1];
  if (last && last.date === principal.paymentDate) {
    last.principal = principal.amount;
    last.amount = last.coupon.add(principal.amount);
  }
  return plan;
}

/**
 * Discount factors for a periodic-compounded yield.
 *
 * DF_i = base^-(e_i) with e_i = f·t_i is evaluated as a running product
 *   DF_i = DF_{i-1} · base^-(e_i − e_{i−1})
 * and the step factor is memoised by its exponent. Consecutive steps are
 * almost always identical (exactly 1 under ACT/ACT; one of a handful of period
 * lengths under ACT/360, ACT/365 and 30/360), so a 30-year bond needs ~2–6
 * fractional powers instead of 60. Fractional decimal.js powers cost ~100 µs,
 * multiplications ~0.5 µs; the extra rounding from the product (~1e-33 per
 * step at 34 digits) is far below the 10-dp output precision.
 */
function discountFactors(plan, y, frequency) {
  const base = ONE.add(new D(y).div(frequency));
  if (base.lte(0)) throw new RangeError('1 + y/f must be positive');
  const memo = new Map();
  const out = [];
  let prevDf = ONE;
  let prevE = ZERO;
  for (const p of plan) {
    const e = p.t.mul(frequency);
    const step = e.sub(prevE);
    const key = step.toString();
    let factor = memo.get(key);
    if (factor === undefined) {
      factor = base.pow(step.neg());
      memo.set(key, factor);
    }
    prevDf = prevDf.mul(factor);
    out.push(prevDf);
    prevE = e;
  }
  return out;
}

function presentValue(plan, dfs) {
  return plan.reduce((acc, p, i) => acc.add(p.amount.mul(dfs[i])), ZERO);
}

/** Dirty PV (currency amount on face value) at yield y. */
function dirtyValueAtYield(plan, y, frequency) {
  return presentValue(plan, discountFactors(plan, y, frequency));
}

/**
 * Analytic Macaulay/modified duration, convexity and DV01 at yield y.
 * Formulas match QuantLib BondFunctions for Compounded yields:
 *   Macaulay  = Σ t·CF·DF / P
 *   Modified  = Macaulay / (1 + y/f)
 *   Convexity = Σ CF·DF·t·(f·t + 1) / (f·(1 + y/f)²) / P
 */
function riskAtYield(plan, y, frequency, faceValue, precomputedDfs) {
  const yD = new D(y);
  const dfs = precomputedDfs || discountFactors(plan, yD, frequency);
  const pv = presentValue(plan, dfs);
  const base = ONE.add(yD.div(frequency));
  let sumT = ZERO;
  let sumC = ZERO;
  plan.forEach((p, i) => {
    const w = p.amount.mul(dfs[i]);
    sumT = sumT.add(w.mul(p.t));
    sumC = sumC.add(w.mul(p.t).mul(p.t.mul(frequency).add(1)));
  });
  const macaulay = sumT.div(pv);
  const modified = macaulay.div(base);
  const convexity = sumC.div(base.pow(2).mul(frequency)).div(pv);
  const dirtyPer100 = pv.div(faceValue).mul(HUNDRED);
  const dv01 = modified.mul(dirtyPer100).mul('0.0001');
  return { macaulay, modified, convexity, dv01Per100: dv01, dfs, pv };
}

module.exports = { buildDiscountPlan, discountFactors, presentValue, dirtyValueAtYield, riskAtYield };
