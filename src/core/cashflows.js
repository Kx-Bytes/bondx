'use strict';
/**
 * Contractual cash flows and accrued interest (FR-03, FR-06).
 *
 * coupon amount  = face × couponRate × yearFraction(accrualStart, accrualEnd)
 * accrued amount = face × couponRate × yearFraction(accrualStart, settlement)
 *
 * Under ACT/ACT (ICMA) a regular coupon is exactly face × rate / f; under the
 * other conventions coupons follow the actual (or 30/360) length of the period,
 * which is the standard behaviour of a fixed-rate leg.
 */
const { ZERO } = require('./decimal');
const { getDayCount } = require('./daycount');
const { generateSchedule } = require('./schedule');

function contextFor(period, frequency) {
  return { refStart: period.refStart, refEnd: period.refEnd, frequency };
}

function buildCashFlows(bond) {
  const dc = getDayCount(bond.dayCount);
  const schedule = generateSchedule(bond);
  const coupons = schedule.periods.map((p) => {
    const ctx = contextFor(p, bond.frequency);
    const yf = dc.yearFraction(p.accrualStart, p.accrualEnd, ctx);
    return {
      type: 'coupon',
      paymentDate: p.accrualEnd,
      accrualStart: p.accrualStart,
      accrualEnd: p.accrualEnd,
      refStart: p.refStart,
      refEnd: p.refEnd,
      isStub: p.isStub,
      yearFraction: yf,
      amount: bond.faceValue.mul(bond.couponRate).mul(yf),
    };
  });
  const principal = { type: 'principal', paymentDate: bond.maturityDate, amount: bond.faceValue };
  return { schedule, coupons, principal };
}

/**
 * Accrued interest at `settlement` (currency amount on the bond's face value).
 * Zero on a coupon date (the coupon has just been paid) and on the issue date.
 */
function accruedInterest(bond, coupons, settlement) {
  const dc = getDayCount(bond.dayCount);
  const current = coupons.find((c) => c.accrualStart < settlement && settlement < c.accrualEnd);
  if (!current) return { amount: ZERO, period: null, accruedDays: 0 };
  const yf = dc.yearFraction(current.accrualStart, settlement, contextFor(current, bond.frequency));
  return {
    amount: bond.faceValue.mul(bond.couponRate).mul(yf),
    period: current,
    accruedDays: settlement - current.accrualStart,
  };
}

module.exports = { buildCashFlows, accruedInterest, contextFor };
