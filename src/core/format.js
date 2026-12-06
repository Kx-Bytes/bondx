'use strict';
/**
 * The single rounding point of the engine (NFR-10).
 *
 * Internal values keep 34 significant digits. When a result leaves the engine,
 * every Decimal is serialised as a fixed-point STRING (so JSON never turns it
 * back into a binary float), rounded half-even:
 *   - prices, yields, amounts, durations, convexity: 10 decimal places
 *   - discount factors:                             12 decimal places
 */
const { D } = require('./decimal');

const DP = Object.freeze({ standard: 10, discountFactor: 12 });

function fmt(value, dp = DP.standard) {
  if (value === null || value === undefined) return null;
  return new D(value).toDecimalPlaces(dp, D.ROUND_HALF_EVEN).toFixed(dp);
}

module.exports = { fmt, DP };
