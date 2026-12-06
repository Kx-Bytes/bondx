'use strict';
const { parseTreasuryCsv, tenorYears } = require('../../src/market/treasury');
const { createCurve, interpolateRate, solveSpread, dirtyValueOnCurve } = require('../../src/core/curve');
const { MarketDataError } = require('../../src/core/errors');
const { parseISO } = require('../../src/core/dates');
const { validateBond } = require('../../src/core/validation');
const { buildCashFlows } = require('../../src/core/cashflows');
const { buildDiscountPlan } = require('../../src/core/pricing');
const { BASE_BOND, price } = require('../helpers');

const HEADER = 'Date,1 Mo,2 Mo,3 Mo,4 Mo,6 Mo,1 Yr,2 Yr,3 Yr,5 Yr,7 Yr,10 Yr,20 Yr,30 Yr';

describe('Treasury CSV import (FR-02)', () => {
  test('parses tenors in months and years', () => {
    expect(tenorYears('3 Mo').toString()).toBe('0.25');
    expect(tenorYears('1.5 Month').toString()).toBe('0.125');
    expect(tenorYears('30 Yr').toString()).toBe('30');
    expect(tenorYears('Date')).toBeNull();
  });

  test('converts percent to decimal and accepts US and ISO dates', () => {
    const csv = `${HEADER}\n12/13/2024,4.33,4.32,4.31,4.29,4.26,4.24,4.24,4.25,4.25,4.33,4.40,4.67,4.60\n2024-12-12,4.3,,,,,,,,,,4.4,,`;
    const { curves, rejected } = parseTreasuryCsv(csv);
    expect(rejected).toEqual([]);
    expect(curves).toHaveLength(2);
    expect(curves[0].points).toHaveLength(13);
    expect(curves[0].points[0].rate.toString()).toBe('0.0433');
    expect(curves[1].points).toHaveLength(2); // blank tenors skipped
  });

  test('reports bad rows instead of dropping them silently', () => {
    const csv = `${HEADER}\nnot-a-date,1,2\n12/13/2024,N/A,N/A,,,,,,,,,,,4.6\n12/13/2024,1,2\n12/13/2024,1,2,3`;
    const { curves, rejected } = parseTreasuryCsv(csv);
    expect(curves).toHaveLength(1);
    expect(rejected.map((r) => r.reason)).toEqual([expect.stringMatching(/invalid date/), 'fewer than two valid rates', expect.stringMatching(/duplicate/)]);
  });

  test('rejects structurally wrong files', () => {
    expect(() => parseTreasuryCsv('')).toThrow(MarketDataError);
    expect(() => parseTreasuryCsv('Tenor,Rate\n1,2')).toThrow(/Date/);
    expect(() => parseTreasuryCsv('Date,foo,bar\n2024-01-01,1,2')).toThrow(/tenor/);
  });
});

describe('curve interpolation and discounting', () => {
  const curve = createCurve({
    curveDate: parseISO('2024-12-13'),
    source: 'test',
    points: [
      { tenorYears: '1', rate: '0.04' },
      { tenorYears: '10', rate: '0.05' },
      { tenorYears: '2', rate: '0.042' },
    ],
  });

  test('sorted, linear between points, flat outside', () => {
    expect(curve.points.map((p) => p.tenorYears.toString())).toEqual(['1', '2', '10']);
    expect(interpolateRate(curve, '0.25').toString()).toBe('0.04');
    expect(interpolateRate(curve, '1.5').toString()).toBe('0.041');
    expect(interpolateRate(curve, '6').toString()).toBe('0.046');
    expect(interpolateRate(curve, '40').toString()).toBe('0.05');
  });

  test('invalid curves are rejected', () => {
    expect(() => createCurve({ points: [{ tenorYears: 1, rate: 0.01 }] })).toThrow(MarketDataError);
    expect(() => createCurve({ points: [{ tenorYears: 1, rate: 0.01 }, { tenorYears: 1, rate: 0.02 }] })).toThrow(/Duplicate/);
  });

  test('implied spread round-trips the curve price', () => {
    const bond = validateBond(BASE_BOND);
    const { coupons, principal } = buildCashFlows(bond);
    const settle = parseISO('2024-12-13');
    const plan = buildDiscountPlan(bond, coupons, principal, settle);
    const pv = dirtyValueOnCurve(curve, plan, settle, '0.0137').pv;
    expect(Math.abs(solveSpread(curve, plan, settle, pv) - 0.0137)).toBeLessThan(1e-10);
  });

  test('curve mode exposes effective risk and curve rates per cash flow', () => {
    const r = price(BASE_BOND, '2024-12-13', { mode: 'curve', spreadBps: '100' }, [-50, 50], curve);
    expect(Number(r.risk.effectiveDuration)).toBeCloseTo(Number(r.risk.modifiedDuration), 0);
    expect(r.cashFlows.find((c) => c.status === 'future').curveRate).toBeDefined();
    expect(r.curve.spreadBps).toBe('100.0000000000');
    expect(Number(r.scenarios[0].dirtyPrice)).toBeGreaterThan(Number(r.scenarios[1].dirtyPrice));
  });

  test('curve mode without a curve is a market-data error', () => {
    expect(() => price(BASE_BOND, '2024-12-13', { mode: 'curve' })).toThrow(MarketDataError);
  });
});
