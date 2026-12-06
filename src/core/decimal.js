'use strict';
/**
 * A dedicated decimal.js constructor for the engine.
 *
 * - 34 significant digits (IEEE-754 decimal128) for every intermediate value.
 * - Banker's rounding (ROUND_HALF_EVEN) wherever rounding is explicitly applied.
 * - Nothing in src/core rounds; rounding happens once, at the output boundary
 *   (see src/core/format.js). This avoids premature rounding (NFR-10).
 */
const DecimalBase = require('decimal.js');

const D = DecimalBase.clone({
  precision: 34,
  rounding: DecimalBase.ROUND_HALF_EVEN,
  toExpNeg: -40,
  toExpPos: 40,
});

const ZERO = new D(0);
const ONE = new D(1);
const HUNDRED = new D(100);

/** Coerce a number | string | Decimal into an engine Decimal. */
function dec(x) {
  if (x instanceof D) return x;
  return new D(x);
}

module.exports = { D, dec, ZERO, ONE, HUNDRED };
