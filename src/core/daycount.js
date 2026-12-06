'use strict';
/**
 * Day-count conventions (FR-04).
 *
 * Every convention exposes the same signature:
 *   yearFraction(d1, d2, ctx) -> Decimal
 * where d1/d2 are date serials and ctx = { refStart, refEnd, frequency } describes
 * the coupon reference period. Only ACT/ACT (ICMA) uses ctx; the others ignore it.
 *
 * Conventions are registered in a lookup table, so adding one (e.g. ACT/365L)
 * is a single new entry plus tests.
 */
const { D, ZERO } = require('./decimal');
const { fromSerial } = require('./dates');

const actual = (d1, d2) => d2 - d1;

/**
 * ACT/ACT ICMA (a.k.a. ISMA / "Bond"): the year fraction of a span inside a
 * coupon reference period is (days in span / days in reference period) / f.
 * A regular full period therefore always accrues exactly 1/f years.
 */
function actActIcma(d1, d2, ctx) {
  if (d1 === d2) return ZERO;
  if (!ctx || ctx.refStart === undefined || ctx.refEnd === undefined || !ctx.frequency) {
    throw new Error('ACT/ACT (ICMA) requires a reference period and frequency');
  }
  const refDays = ctx.refEnd - ctx.refStart;
  return new D(actual(d1, d2)).div(refDays).div(ctx.frequency);
}

const act360 = (d1, d2) => new D(actual(d1, d2)).div(360);
const act365Fixed = (d1, d2) => new D(actual(d1, d2)).div(365);

/**
 * 30/360 Bond Basis (ISDA 2006 4.16(f), QuantLib Thirty360::BondBasis):
 *   D1 = min(D1, 30); if D2 == 31 and D1 == 30 then D2 = 30.
 */
function thirty360(d1, d2) {
  const a = fromSerial(d1);
  const b = fromSerial(d2);
  const dd1 = Math.min(a.d, 30);
  let dd2 = b.d;
  if (dd2 === 31 && dd1 === 30) dd2 = 30;
  const days = 360 * (b.y - a.y) + 30 * (b.m - a.m) + (dd2 - dd1);
  return new D(days).div(360);
}

const CONVENTIONS = Object.freeze({
  'ACT/ACT': { id: 'ACT/ACT', description: 'Actual/Actual (ICMA)', yearFraction: actActIcma },
  'ACT/360': { id: 'ACT/360', description: 'Actual/360', yearFraction: act360 },
  'ACT/365': { id: 'ACT/365', description: 'Actual/365 (Fixed)', yearFraction: act365Fixed },
  '30/360': { id: '30/360', description: '30/360 (Bond Basis)', yearFraction: thirty360 },
});

const ALIASES = Object.freeze({
  'ACT/ACT': 'ACT/ACT',
  'ACT/ACT ICMA': 'ACT/ACT',
  'ACT/ACT ISMA': 'ACT/ACT',
  'ACTUAL/ACTUAL': 'ACT/ACT',
  'ACT/360': 'ACT/360',
  'ACTUAL/360': 'ACT/360',
  'ACT/365': 'ACT/365',
  'ACT/365F': 'ACT/365',
  'ACT/365 FIXED': 'ACT/365',
  'ACTUAL/365': 'ACT/365',
  '30/360': '30/360',
  '30/360 BOND': '30/360',
  '30/360 BOND BASIS': '30/360',
});

function normalizeDayCount(name) {
  if (typeof name !== 'string') return null;
  return ALIASES[name.trim().toUpperCase()] || null;
}

function getDayCount(name) {
  const key = normalizeDayCount(name);
  if (!key) throw new Error(`Unsupported day-count convention: ${name}`);
  return CONVENTIONS[key];
}

module.exports = {
  CONVENTIONS,
  SUPPORTED_DAY_COUNTS: Object.keys(CONVENTIONS),
  normalizeDayCount,
  getDayCount,
};
