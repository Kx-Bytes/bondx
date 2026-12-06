'use strict';
const { getDayCount, normalizeDayCount, SUPPORTED_DAY_COUNTS } = require('../../src/core/daycount');
const { parseISO, addMonths, isEndOfMonth, toISO, isLeapYear } = require('../../src/core/dates');
const { D } = require('../../src/core/decimal');

const d = parseISO;
const yf = (conv, a, b, ctx) => getDayCount(conv).yearFraction(d(a), d(b), ctx).toString();

describe('dates', () => {
  test('strict ISO parsing rejects impossible dates and bad formats', () => {
    expect(d('2024-02-29')).not.toBeNull();
    expect(d('2023-02-29')).toBeNull();
    expect(d('2024-13-01')).toBeNull();
    expect(d('2024-1-01')).toBeNull();
    expect(d('01/02/2024')).toBeNull();
    expect(d(20240101)).toBeNull();
  });
  test('round trip and leap years', () => {
    expect(toISO(d('2000-02-29'))).toBe('2000-02-29');
    expect(isLeapYear(1900)).toBe(false);
    expect(isLeapYear(2000)).toBe(true);
  });
  test('addMonths clamps to month length and honours end-of-month', () => {
    expect(toISO(addMonths(d('2024-08-31'), -6))).toBe('2024-02-29');
    expect(toISO(addMonths(d('2024-02-29'), 6, true))).toBe('2024-08-31');
    expect(toISO(addMonths(d('2024-01-31'), 1))).toBe('2024-02-29');
    expect(toISO(addMonths(d('2024-03-15'), -15))).toBe('2022-12-15');
    expect(isEndOfMonth(d('2023-02-28'))).toBe(true);
  });
});

describe('day-count conventions (FR-04)', () => {
  test('aliases normalise and unknown conventions are rejected', () => {
    expect(SUPPORTED_DAY_COUNTS).toEqual(['ACT/ACT', 'ACT/360', 'ACT/365', '30/360']);
    expect(normalizeDayCount('actual/360')).toBe('ACT/360');
    expect(normalizeDayCount('ACT/365F')).toBe('ACT/365');
    expect(normalizeDayCount('ACT/ACT ICMA')).toBe('ACT/ACT');
    expect(normalizeDayCount('BUS/252')).toBeNull();
    expect(() => getDayCount('BUS/252')).toThrow(/Unsupported/);
  });

  test('ACT/360 and ACT/365 count actual days', () => {
    expect(yf('ACT/360', '2024-01-01', '2024-07-01')).toBe(new D(182).div(360).toString());
    expect(yf('ACT/365', '2024-01-01', '2025-01-01')).toBe(new D(366).div(365).toString());
    expect(yf('ACT/365', '2023-01-01', '2024-01-01')).toBe('1');
  });

  test.each([
    ['2024-01-31', '2024-02-29', 29], // D1 31 -> 30
    ['2024-01-30', '2024-03-31', 60], // D2 31 -> 30 because D1 = 30
    ['2024-01-15', '2024-03-31', 76], // D2 stays 31 because D1 < 30
    ['2023-02-28', '2023-08-31', 183], // no February adjustment in Bond Basis
    ['2023-01-15', '2024-01-15', 360],
  ])('30/360 Bond Basis %s -> %s = %d/360', (a, b, days) => {
    expect(yf('30/360', a, b)).toBe(new D(days).div(360).toString());
  });

  test('ACT/ACT ICMA pro-rates inside the reference period', () => {
    const ctx = { refStart: d('2024-01-15'), refEnd: d('2024-07-15'), frequency: 2 };
    expect(yf('ACT/ACT', '2024-01-15', '2024-07-15', ctx)).toBe('0.5'); // full period = 1/f exactly
    expect(yf('ACT/ACT', '2024-01-15', '2024-03-10', ctx)).toBe(new D(55).div(182).div(2).toString());
    expect(yf('ACT/ACT', '2024-03-10', '2024-03-10', ctx)).toBe('0');
  });

  test('ACT/ACT ICMA without a reference period is a programming error', () => {
    expect(() => getDayCount('ACT/ACT').yearFraction(d('2024-01-01'), d('2024-02-01'))).toThrow(/reference period/);
  });

  test('year fractions are additive for ACT conventions', () => {
    for (const conv of ['ACT/360', 'ACT/365']) {
      const a = getDayCount(conv).yearFraction(d('2024-01-01'), d('2024-05-17'));
      const b = getDayCount(conv).yearFraction(d('2024-05-17'), d('2024-12-31'));
      const whole = getDayCount(conv).yearFraction(d('2024-01-01'), d('2024-12-31'));
      expect(a.add(b).eq(whole)).toBe(true);
    }
  });
});
