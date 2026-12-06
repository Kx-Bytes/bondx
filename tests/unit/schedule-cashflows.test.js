'use strict';
const { validateBond } = require('../../src/core/validation');
const { generateSchedule } = require('../../src/core/schedule');
const { buildCashFlows, accruedInterest } = require('../../src/core/cashflows');
const { parseISO, toISO } = require('../../src/core/dates');
const { BASE_BOND } = require('../helpers');

const iso = (periods, key) => periods.map((p) => toISO(p[key]));

describe('schedule generation (FR-03)', () => {
  test('regular semi-annual schedule rolls back from maturity to issue', () => {
    const { periods, endOfMonth } = generateSchedule(validateBond(BASE_BOND));
    expect(periods).toHaveLength(20);
    expect(endOfMonth).toBe(false);
    expect(toISO(periods[0].accrualStart)).toBe('2020-01-15');
    expect(toISO(periods[0].accrualEnd)).toBe('2020-07-15');
    expect(toISO(periods[19].accrualEnd)).toBe('2030-01-15');
    expect(periods.some((p) => p.isStub)).toBe(false);
    // contiguous, no gaps or overlaps
    for (let i = 1; i < periods.length; i += 1) expect(periods[i].accrualStart).toBe(periods[i - 1].accrualEnd);
  });

  test('odd maturity day creates a single short FRONT stub with a notional reference period', () => {
    const bond = validateBond({ ...BASE_BOND, issueDate: '2024-02-02', maturityDate: '2034-04-15' });
    const { periods } = generateSchedule(bond);
    expect(periods[0].isStub).toBe(true);
    expect(toISO(periods[0].accrualStart)).toBe('2024-02-02');
    expect(toISO(periods[0].accrualEnd)).toBe('2024-04-15');
    expect(toISO(periods[0].refStart)).toBe('2023-10-15');
    expect(periods.slice(1).every((p) => !p.isStub)).toBe(true);
    expect(periods).toHaveLength(21);
  });

  test('end-of-month maturity pins every coupon to month end', () => {
    const bond = validateBond({ ...BASE_BOND, issueDate: '2022-02-28', maturityDate: '2032-08-31' });
    const { periods, endOfMonth } = generateSchedule(bond);
    expect(endOfMonth).toBe(true);
    expect(iso(periods, 'accrualEnd').slice(0, 4)).toEqual(['2022-08-31', '2023-02-28', '2023-08-31', '2024-02-29']);
  });

  test('without EOM, day 30 maturities clamp in February but do not drift', () => {
    const bond = validateBond({ ...BASE_BOND, issueDate: '2023-08-30', maturityDate: '2025-08-30' });
    expect(iso(generateSchedule(bond).periods, 'accrualEnd')).toEqual(['2024-02-29', '2024-08-30', '2025-02-28', '2025-08-30']);
  });

  test('a bond shorter than one period has exactly one stub coupon', () => {
    const bond = validateBond({ ...BASE_BOND, issueDate: '2024-03-01', maturityDate: '2024-05-15' });
    const { periods } = generateSchedule(bond);
    expect(periods).toHaveLength(1);
    expect(periods[0].isStub).toBe(true);
  });

  test.each([1, 2, 4, 12])('frequency %i produces term × f regular periods', (f) => {
    const { periods } = generateSchedule(validateBond({ ...BASE_BOND, frequency: f }));
    expect(periods).toHaveLength(10 * f);
  });
});

describe('cash flows and accrued interest (FR-03, FR-06)', () => {
  test('ACT/ACT regular coupons are exactly face × rate / f, principal at maturity', () => {
    const { coupons, principal } = buildCashFlows(validateBond(BASE_BOND));
    expect(coupons.every((c) => c.amount.eq(25))).toBe(true);
    expect(principal.amount.eq(1000)).toBe(true);
    expect(toISO(principal.paymentDate)).toBe('2030-01-15');
  });

  test('ACT/360 coupons follow actual period length', () => {
    const { coupons } = buildCashFlows(validateBond({ ...BASE_BOND, dayCount: 'ACT/360' }));
    // 2020-01-15 -> 2020-07-15 = 182 days
    expect(coupons[0].amount.toString()).toBe('25.27777777777777777777777777777778');
  });

  test('stub coupon is pro-rated over the notional period (ACT/ACT)', () => {
    const bond = validateBond({ ...BASE_BOND, issueDate: '2024-02-02', maturityDate: '2034-04-15' });
    const { coupons } = buildCashFlows(bond);
    // 73 accrual days over a 183-day notional period (2023-10-15 -> 2024-04-15)
    expect(coupons[0].amount.toFixed(10)).toBe((1000 * 0.05 * (73 / 183) / 2).toFixed(10));
  });

  test('accrued interest is zero on issue and coupon dates and linear in between', () => {
    const bond = validateBond(BASE_BOND);
    const { coupons } = buildCashFlows(bond);
    expect(accruedInterest(bond, coupons, parseISO('2020-01-15')).amount.eq(0)).toBe(true);
    expect(accruedInterest(bond, coupons, parseISO('2024-07-15')).amount.eq(0)).toBe(true);
    const mid = accruedInterest(bond, coupons, parseISO('2024-03-10'));
    expect(mid.accruedDays).toBe(55);
    expect(mid.amount.toFixed(12)).toBe(((25 * 55) / 182).toFixed(12));
  });
});
