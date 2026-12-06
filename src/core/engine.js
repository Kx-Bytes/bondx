'use strict';
/**
 * Valuation orchestrator: turns validated inputs into a complete, serialisable
 * valuation (FR-05 … FR-09). Pure and deterministic: no I/O, no clock, no
 * randomness — the same inputs always give byte-identical output.
 */
const { D, HUNDRED } = require('./decimal');
const { toISO } = require('./dates');
const { buildCashFlows, accruedInterest } = require('./cashflows');
const { buildDiscountPlan, discountFactors, presentValue, dirtyValueAtYield, riskAtYield } = require('./pricing');
const { solveYield } = require('./ytm');
const { dirtyValueOnCurve, effectiveRisk } = require('./curve');
const { fmt, DP } = require('./format');
const { MarketDataError } = require('./errors');

const BP = new D('0.0001');

function per100(amount, face) {
  return amount.div(face).mul(HUNDRED);
}

function yieldScenarios(plan, bond, y, risk, baseDirty, accruedAmt, shifts) {
  return shifts.map((bps) => {
    const dy = BP.mul(bps);
    const dirty = dirtyValueAtYield(plan, y.add(dy), bond.frequency);
    const change = dirty.sub(baseDirty);
    const pct = change.div(baseDirty);
    const approxPct = risk.modified.neg().mul(dy).add(risk.convexity.mul(dy.pow(2)).div(2));
    return {
      shiftBps: bps,
      yield: fmt(y.add(dy)),
      dirtyPrice: fmt(per100(dirty, bond.faceValue)),
      cleanPrice: fmt(per100(dirty.sub(accruedAmt), bond.faceValue)),
      priceChangePer100: fmt(per100(change, bond.faceValue)),
      percentChange: fmt(pct.mul(100)),
      durationConvexityEstimatePercent: fmt(approxPct.mul(100)),
      estimateErrorPercent: fmt(approxPct.sub(pct).mul(100)),
    };
  });
}

function curveScenarios(curve, plan, bond, settlement, spread, baseDirty, accruedAmt, shifts) {
  return shifts.map((bps) => {
    const s = spread.add(BP.mul(bps));
    const dirty = dirtyValueOnCurve(curve, plan, settlement, s).pv;
    const change = dirty.sub(baseDirty);
    return {
      shiftBps: bps,
      spreadBps: fmt(s.div(BP)),
      dirtyPrice: fmt(per100(dirty, bond.faceValue)),
      cleanPrice: fmt(per100(dirty.sub(accruedAmt), bond.faceValue)),
      priceChangePer100: fmt(per100(change, bond.faceValue)),
      percentChange: fmt(change.div(baseDirty).mul(100)),
    };
  });
}

/**
 * @param {object} args
 * @param {object} args.bond         normalised bond (validation.validateBond)
 * @param {number} args.settlement   valuation/settlement date serial (T+0)
 * @param {object} args.pricing      validated pricing instruction
 * @param {number[]} args.scenariosBps parallel shifts in basis points
 * @param {object} [args.curve]      curve (required for mode 'curve')
 */
function valueBond({ bond, settlement, pricing, scenariosBps, curve }) {
  const { schedule, coupons, principal } = buildCashFlows(bond);
  const plan = buildDiscountPlan(bond, coupons, principal, settlement);
  const accrued = accruedInterest(bond, coupons, settlement);
  const face = bond.faceValue;

  let y;
  let dirty;
  let yieldDfs = null;
  let solver = null;
  let curveInfo = null;
  let effective = null;
  let curveRows = null;

  if (pricing.mode === 'yield') {
    y = pricing.yield;
    yieldDfs = discountFactors(plan, y, bond.frequency);
    dirty = presentValue(plan, yieldDfs);
  } else if (pricing.mode === 'price') {
    const targetDirty = pricing.cleanPrice.mul(face).div(HUNDRED).add(accrued.amount);
    const sol = solveYield(plan, bond.frequency, targetDirty, bond.couponRate.toNumber() || 0.05);
    y = new D(sol.yield.toPrecision(17));
    yieldDfs = discountFactors(plan, y, bond.frequency);
    dirty = presentValue(plan, yieldDfs);
    solver = {
      method: 'safeguarded Newton-Raphson (bisection fallback)',
      iterations: sol.iterations,
      bisectionSteps: sol.bisections,
      inputCleanPrice: fmt(pricing.cleanPrice),
      repricingResidualPer100: fmt(per100(dirty.sub(targetDirty), face).abs(), 14),
    };
  } else if (pricing.mode === 'curve') {
    if (!curve) throw new MarketDataError('Curve pricing requires market data for the requested curve date');
    const spread = pricing.spreadBps.mul(BP);
    const onCurve = dirtyValueOnCurve(curve, plan, settlement, spread);
    dirty = onCurve.pv;
    const sol = solveYield(plan, bond.frequency, dirty, bond.couponRate.toNumber() || 0.05);
    y = new D(sol.yield.toPrecision(17));
    effective = effectiveRisk(curve, plan, settlement, spread, face, dirty);
    curveRows = onCurve;
    curveInfo = {
      curveDate: toISO(curve.curveDate),
      source: curve.source,
      spreadBps: fmt(pricing.spreadBps),
      interpolation: 'linear in tenor, flat extrapolation',
      compounding: 'semi-annual on ACT/365F time',
    };
  } else {
    throw new Error(`Unknown pricing mode ${pricing.mode}`);
  }

  const risk = riskAtYield(plan, y, bond.frequency, face, yieldDfs);
  const clean = dirty.sub(accrued.amount);

  const cashFlowRows = coupons.map((c) => {
    const idx = plan.findIndex((p) => p.date === c.paymentDate);
    const isFinal = c.paymentDate === principal.paymentDate;
    const row = {
      paymentDate: toISO(c.paymentDate),
      accrualStart: toISO(c.accrualStart),
      accrualEnd: toISO(c.accrualEnd),
      isStub: c.isStub,
      yearFraction: fmt(c.yearFraction),
      coupon: fmt(c.amount),
      principal: fmt(isFinal ? principal.amount : 0),
      total: fmt(isFinal ? c.amount.add(principal.amount) : c.amount),
      status: idx === -1 ? 'paid' : 'future',
    };
    if (idx !== -1) {
      const p = plan[idx];
      const df = curveRows ? curveRows.dfs[idx] : risk.dfs[idx];
      row.timeYears = fmt(curveRows ? curveRows.times[idx] : p.t);
      row.discountFactor = fmt(df, DP.discountFactor);
      row.presentValue = fmt(p.amount.mul(df));
      if (curveRows) row.curveRate = fmt(curveRows.rates[idx]);
    }
    return row;
  });

  const scenarios =
    pricing.mode === 'curve'
      ? curveScenarios(curve, plan, bond, settlement, pricing.spreadBps.mul(BP), dirty, accrued.amount, scenariosBps)
      : yieldScenarios(plan, bond, y, risk, dirty, accrued.amount, scenariosBps);

  return {
    valuationDate: toISO(settlement),
    pricingMode: pricing.mode,
    price: {
      dirtyPrice: fmt(per100(dirty, face)),
      cleanPrice: fmt(per100(clean, face)),
      accruedInterest: fmt(per100(accrued.amount, face)),
      dirtyValue: fmt(dirty),
      cleanValue: fmt(clean),
      accruedAmount: fmt(accrued.amount),
      accruedDays: accrued.accruedDays,
      quoteBasis: 'per 100 face; *Value fields are currency amounts on faceValue',
    },
    yieldToMaturity: fmt(y),
    risk: {
      macaulayDuration: fmt(risk.macaulay),
      modifiedDuration: fmt(risk.modified),
      convexity: fmt(risk.convexity),
      dv01Per100: fmt(risk.dv01Per100),
      ...(effective && {
        effectiveDuration: fmt(effective.effectiveDuration),
        effectiveConvexity: fmt(effective.effectiveConvexity),
        curveDv01Per100: fmt(effective.dv01Per100),
      }),
    },
    solver,
    curve: curveInfo,
    schedule: {
      endOfMonth: schedule.endOfMonth,
      hasFrontStub: schedule.periods[0].isStub,
      couponCount: coupons.length,
      remainingCashFlows: plan.length,
    },
    cashFlows: cashFlowRows,
    scenarios,
  };
}

module.exports = { valueBond };
