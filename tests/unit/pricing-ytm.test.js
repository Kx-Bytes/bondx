'use strict';
const { validateBond } = require('../../src/core/validation');
const { buildCashFlows } = require('../../src/core/cashflows');
const { buildDiscountPlan, dirtyValueAtYield } = require('../../src/core/pricing');
const { solveYield } = require('../../src/core/ytm');
const { NumericalError } = require('../../src/core/errors');
const { parseISO } = require('../../src/core/dates');
const { BASE_BOND, price } = require('../helpers');

function planFor(raw, settle) {
  const bond = validateBond(raw);
  const { coupons, principal } = buildCashFlows(bond);
  return { bond, plan: buildDiscountPlan(bond, coupons, principal, parseISO(settle)) };
}

describe('pricing (FR-05, FR-06)', () => {
  test('textbook check: 2-year 6% annual bond at 5% = 101.8594104308', () => {
    // 6/1.05 + 106/1.05^2 = 101.859410430839...
    const r = price({ ...BASE_BOND, couponRate: '0.06', frequency: 1, issueDate: '2024-01-01', maturityDate: '2026-01-01' }, '2024-01-01', {
      mode: 'yield',
      yield: '0.05',
    });
    expect(r.price.dirtyPrice).toBe('101.8594104308');
    expect(r.price.accruedInterest).toBe('0.0000000000');
  });

  test('par bond on a coupon date prices at exactly 100', () => {
    const r = price(BASE_BOND, '2025-07-15', { mode: 'yield', yield: '0.05' });
    expect(r.price.cleanPrice).toBe('100.0000000000');
  });

  test('zero coupon at 4% semi-annual, 2 years = 100 / 1.02^4', () => {
    const r = price({ ...BASE_BOND, couponRate: '0', issueDate: '2024-01-15', maturityDate: '2026-01-15' }, '2024-01-15', {
      mode: 'yield',
      yield: '0.04',
    });
    expect(r.price.dirtyPrice).toBe((100 / 1.02 ** 4).toFixed(10));
    expect(r.risk.macaulayDuration).toBe('2.0000000000');
  });

  test('cash flows on the settlement date are excluded', () => {
    const { plan } = planFor(BASE_BOND, '2024-07-15');
    expect(plan[0].date).toBe(parseISO('2025-01-15'));
    expect(plan).toHaveLength(11);
  });

  test('mid-period discount exponent is w + k with w = remaining fraction (ACT/ACT)', () => {
    const { plan } = planFor(BASE_BOND, '2024-03-10');
    // 2024-03-10 -> 2024-07-15 = 127 days of a 182-day period
    expect(plan[0].t.mul(2).toFixed(12)).toBe((127 / 182).toFixed(12));
    expect(plan[1].t.mul(2).toFixed(12)).toBe((1 + 127 / 182).toFixed(12));
  });

  test('result serialises numbers as fixed 10-dp strings (single rounding point)', () => {
    const r = price(BASE_BOND, '2024-03-10', { mode: 'yield', yield: '0.0612345' });
    for (const v of Object.values(r.risk)) expect(v).toMatch(/^-?\d+\.\d{10}$/);
    expect(r.cashFlows.find((c) => c.status === 'future').discountFactor).toMatch(/^\d+\.\d{12}$/);
  });
});

describe('yield to maturity (FR-07)', () => {
  test('recovers the generating yield across a wide range', () => {
    const { bond, plan } = planFor({ ...BASE_BOND, maturityDate: '2050-01-15' }, '2024-03-10');
    for (const y of [-0.004, 0, 0.0001, 0.03, 0.12, 0.45, 1.5]) {
      const dirty = dirtyValueAtYield(plan, y, bond.frequency);
      expect(Math.abs(solveYield(plan, bond.frequency, dirty, 0.05).yield - y)).toBeLessThan(1e-10);
    }
  });

  test('converges from a terrible starting guess', () => {
    const { bond, plan } = planFor(BASE_BOND, '2024-03-10');
    const dirty = dirtyValueAtYield(plan, 0.08, bond.frequency);
    const res = solveYield(plan, bond.frequency, dirty, 1.99);
    expect(Math.abs(res.yield - 0.08)).toBeLessThan(1e-10);
    expect(res.iterations).toBeLessThan(60);
  });

  test('rejects prices that imply impossible yields instead of returning garbage', () => {
    const { bond, plan } = planFor(BASE_BOND, '2024-03-10');
    expect(() => solveYield(plan, bond.frequency, 1e9, 0.05)).toThrow(NumericalError);
    expect(() => solveYield(plan, bond.frequency, 0.0001, 0.05)).toThrow(NumericalError);
    expect(() => solveYield(plan, bond.frequency, -1, 0.05)).toThrow(NumericalError);
  });

  test('price mode reports solver diagnostics and a tiny repricing residual', () => {
    const r = price(BASE_BOND, '2024-03-10', { mode: 'price', cleanPrice: '93.25' });
    expect(r.solver.iterations).toBeGreaterThan(0);
    expect(Number(r.solver.repricingResidualPer100)).toBeLessThan(1e-9);
    expect(r.price.cleanPrice).toBe('93.2500000000');
  });
});
