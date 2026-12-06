'use strict';
/**
 * Property-based invariant suite (Mandate 3, NFR-08).
 *
 * fast-check generates thousands of random bonds (every day count, frequency,
 * stubs, end-of-month, zero coupons, settlement anywhere in the life of the
 * bond) and asserts the financial invariants hold for ALL of them — no fixture
 * tuning, no hard-coded expectations. Seeds are fixed so failures reproduce.
 */
const fc = require('fast-check');
const { D } = require('../../src/core/decimal');
const { toISO, toSerial } = require('../../src/core/dates');
const { price } = require('../helpers');
const { sha256 } = require('../../src/audit/audit');

const RUNS = Number(process.env.FC_RUNS || 300);
const opts = (seed) => ({ numRuns: RUNS, seed });

const bondArb = fc
  .record({
    issue: fc.integer({ min: toSerial(1995, 1, 1), max: toSerial(2030, 12, 31) }),
    termDays: fc.integer({ min: 30, max: 365 * 40 }),
    frequency: fc.constantFrom(1, 2, 4, 12),
    dayCount: fc.constantFrom('ACT/ACT', 'ACT/360', 'ACT/365', '30/360'),
    couponBps: fc.oneof(fc.constant(0), fc.integer({ min: 1, max: 1500 })),
    face: fc.constantFrom('100', '1000', '25000', '1000000'),
    settleFrac: fc.double({ min: 0, max: 0.999, noNaN: true }),
    yieldBps: fc.integer({ min: -100, max: 2500 }),
  })
  .map((x) => {
    const maturity = x.issue + x.termDays;
    const settle = x.issue + Math.floor(x.settleFrac * (maturity - x.issue));
    return {
      bond: {
        faceValue: x.face,
        couponRate: new D(x.couponBps).div(10000).toString(),
        issueDate: toISO(x.issue),
        maturityDate: toISO(maturity),
        frequency: x.frequency,
        dayCount: x.dayCount,
      },
      valuationDate: toISO(settle),
      yield: new D(x.yieldBps).div(10000).toString(),
    };
  });

const atYield = (c, extra = {}) => price(c.bond, c.valuationDate, { mode: 'yield', yield: c.yield, ...extra }, []);

describe('pricing invariants (property-based)', () => {
  test('clean + accrued = dirty exactly, for both per-100 quotes and currency amounts', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const { price: p } = atYield(c);
        expect(new D(p.cleanPrice).add(p.accruedInterest).sub(p.dirtyPrice).abs().lte('1e-10')).toBe(true);
        expect(new D(p.cleanValue).add(p.accruedAmount).sub(p.dirtyValue).abs().lte('1e-10')).toBe(true);
      }),
      opts(1),
    );
  });

  test('accrued interest is within [0, current coupon] and never negative', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const r = atYield(c);
        const accrued = new D(r.price.accruedAmount);
        const next = r.cashFlows.find((cf) => cf.status === 'future');
        expect(accrued.gte(0)).toBe(true);
        expect(accrued.lte(new D(next.coupon).add('1e-10'))).toBe(true);
      }),
      opts(2),
    );
  });

  test('present value of the cash-flow table sums to the dirty value', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const r = atYield(c);
        const sum = r.cashFlows.filter((cf) => cf.status === 'future').reduce((a, cf) => a.add(cf.presentValue), new D(0));
        // each row is rounded to 10 dp, so allow n × 0.5e-10
        expect(sum.sub(r.price.dirtyValue).abs().lte(new D(r.cashFlows.length).mul('1e-10'))).toBe(true);
      }),
      opts(3),
    );
  });

  test('price is strictly decreasing in yield; convexity and durations are positive', () => {
    fc.assert(
      fc.property(bondArb, fc.integer({ min: 1, max: 300 }), (c, bump) => {
        const base = atYield(c);
        const up = atYield({ ...c, yield: new D(c.yield).add(new D(bump).div(10000)).toString() });
        expect(new D(up.price.dirtyPrice).lt(base.price.dirtyPrice)).toBe(true);
        expect(new D(base.risk.convexity).gt(0)).toBe(true);
        expect(new D(base.risk.macaulayDuration).gt(0)).toBe(true);
        expect(new D(base.risk.modifiedDuration).lt(base.risk.macaulayDuration) || new D(c.yield).lte(0)).toBe(true);
      }),
      opts(4),
    );
  });

  test('Macaulay duration never exceeds time to final cash flow (equal for zero coupon)', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const r = atYield(c);
        const last = r.cashFlows[r.cashFlows.length - 1];
        const mac = new D(r.risk.macaulayDuration);
        expect(mac.lte(new D(last.timeYears).add('1e-9'))).toBe(true);
        if (new D(c.bond.couponRate).eq(0)) expect(mac.sub(last.timeYears).abs().lte('1e-9')).toBe(true);
      }),
      opts(5),
    );
  });

  test('YTM round trip: price(y) -> solve -> y (|Δy| < 1e-9)', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const fwd = atYield(c);
        const back = price(c.bond, c.valuationDate, { mode: 'price', cleanPrice: fwd.price.cleanPrice }, []);
        // the clean price is rounded to 10 dp, which bounds achievable yield precision
        const tol = new D('1e-9').add(new D('1e-10').div(new D(fwd.risk.dv01Per100).mul(10000).add('1e-12')));
        expect(new D(back.yieldToMaturity).sub(c.yield).abs().lte(tol)).toBe(true);
      }),
      opts(6),
    );
  });

  test('duration + convexity estimate is accurate to O(Δy³) for small shifts', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const r = price(c.bond, c.valuationDate, { mode: 'yield', yield: c.yield }, [-10, 10]);
        for (const s of r.scenarios) expect(Math.abs(Number(s.estimateErrorPercent))).toBeLessThan(0.01);
      }),
      opts(7),
    );
  });

  test('scenario prices are monotone in the shift', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const r = price(c.bond, c.valuationDate, { mode: 'yield', yield: c.yield }, [-100, -25, 25, 100]);
        const prices = r.scenarios.map((s) => new D(s.dirtyPrice));
        for (let i = 1; i < prices.length; i += 1) expect(prices[i].lt(prices[i - 1])).toBe(true);
      }),
      opts(8),
    );
  });

  test('face value scales amounts linearly but leaves per-100 quotes unchanged', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        const a = atYield({ ...c, bond: { ...c.bond, faceValue: '100' } });
        const b = atYield({ ...c, bond: { ...c.bond, faceValue: '1000000' } });
        expect(a.price.cleanPrice).toBe(b.price.cleanPrice);
        expect(new D(a.price.dirtyValue).mul(10000).sub(b.price.dirtyValue).abs().lte('1e-5')).toBe(true);
      }),
      opts(9),
    );
  });

  test('determinism: identical inputs give byte-identical results (NFR-02)', () => {
    fc.assert(
      fc.property(bondArb, (c) => {
        expect(sha256(atYield(c))).toBe(sha256(atYield(c)));
      }),
      { numRuns: 50, seed: 10 },
    );
  });
});

describe('closed-form anchors', () => {
  test.each(['ACT/ACT', '30/360'])('%s: coupon = yield on a regular coupon date -> exactly par', (dayCount) => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 1200 }),
        fc.constantFrom(1, 2, 4, 12),
        fc.integer({ min: 1, max: 30 }),
        fc.integer({ min: 0, max: 29 }),
        (cBps, f, years, k) => {
          const issue = toSerial(2001, 3, 15);
          const bond = {
            faceValue: '1000',
            couponRate: new D(cBps).div(10000).toString(),
            issueDate: toISO(issue),
            maturityDate: `${2001 + years}-03-15`,
            frequency: f,
            dayCount,
          };
          const settleYear = 2001 + Math.min(k, years - 1);
          const r = price(bond, `${settleYear}-03-15`, { mode: 'yield', yield: bond.couponRate }, []);
          expect(r.price.cleanPrice).toBe('100.0000000000');
        },
      ),
      { numRuns: 150, seed: 11 },
    );
  });
});
