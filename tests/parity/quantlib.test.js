'use strict';
/**
 * Numerical parity with QuantLib 1.36 (NFR-01).
 *
 * The fixtures are produced by tests/reference/generate_quantlib_fixtures.py
 * (seeded random bonds across all conventions) and committed. They are a test
 * oracle only: no engine code reads them.
 */
const fixtures = require('../fixtures/quantlib_reference.json');
const { price } = require('../helpers');

const TOL = 1e-8; // per 100 face; observed max error is ~5e-11 (output rounding)

describe(`QuantLib parity (${fixtures.generator}, ${fixtures.cases.length} cases)`, () => {
  test('fixture set covers every convention, frequency, stubs, EOM and zero coupons', () => {
    const dcs = new Set(fixtures.cases.map((c) => c.bond.dayCount));
    const fs = new Set(fixtures.cases.map((c) => c.bond.frequency));
    expect([...dcs].sort()).toEqual(['30/360', 'ACT/360', 'ACT/365', 'ACT/ACT']);
    expect([...fs].sort()).toEqual([1, 12, 2, 4]);
    expect(fixtures.cases.some((c) => c.bond.endOfMonth)).toBe(true);
    expect(fixtures.cases.some((c) => c.bond.couponRate === '0.0000')).toBe(true);
  });

  test.each(fixtures.cases.map((c) => [c.id, c]))('%s price, accrued, duration, convexity', (_id, c) => {
    const r = price(c.bond, c.valuationDate, { mode: 'yield', yield: c.yield });
    expect(Math.abs(Number(r.price.cleanPrice) - c.expected.cleanPrice)).toBeLessThan(TOL);
    expect(Math.abs(Number(r.price.dirtyPrice) - c.expected.dirtyPrice)).toBeLessThan(TOL);
    expect(Math.abs(Number(r.price.accruedInterest) - c.expected.accruedInterest)).toBeLessThan(TOL);
    expect(Math.abs(Number(r.risk.macaulayDuration) - c.expected.macaulayDuration)).toBeLessThan(TOL);
    expect(Math.abs(Number(r.risk.modifiedDuration) - c.expected.modifiedDuration)).toBeLessThan(TOL);
    expect(Math.abs(Number(r.risk.convexity) - c.expected.convexity)).toBeLessThan(1e-7);
    expect(r.schedule.couponCount).toBe(c.expected.couponCount);
  });

  test.each(fixtures.cases.map((c) => [c.id, c]))('%s yield implied by clean price', (_id, c) => {
    const r = price(c.bond, c.valuationDate, { mode: 'price', cleanPrice: c.inverse.cleanPrice });
    expect(Math.abs(Number(r.yieldToMaturity) - c.inverse.expectedYield)).toBeLessThan(1e-9);
  });
});
