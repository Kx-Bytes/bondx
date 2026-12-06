'use strict';
const {
  validateBond,
  validateValuationDate,
  validatePricing,
  validateScenarios,
  DEFAULT_SCENARIOS_BPS,
} = require('../../src/core/validation');
const { ValidationError } = require('../../src/core/errors');
const { BASE_BOND } = require('../helpers');

function issuesOf(fn) {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);
    return e.issues.map((i) => i.field);
  }
  throw new Error('expected ValidationError');
}

describe('bond validation (FR-01, NFR-05)', () => {
  test('accepts valid terms and normalises aliases', () => {
    const b = validateBond({ ...BASE_BOND, dayCount: 'actual/360', faceValue: 1000, couponRate: 0.05 });
    expect(b.dayCount).toBe('ACT/360');
    expect(b.faceValue.toString()).toBe('1000');
    expect(Object.isFrozen(b)).toBe(true);
  });

  test('reports every missing field at once', () => {
    expect(issuesOf(() => validateBond({}))).toEqual(['faceValue', 'couponRate', 'issueDate', 'maturityDate', 'frequency', 'dayCount']);
  });

  test('collects all invalid fields in one error', () => {
    const fields = issuesOf(() =>
      validateBond({ faceValue: '-5', couponRate: '5', issueDate: '2024-02-30', maturityDate: 'soon', frequency: 3, dayCount: 'BUS/252' }),
    );
    expect(fields).toEqual(expect.arrayContaining(['faceValue', 'couponRate', 'issueDate', 'maturityDate', 'frequency', 'dayCount']));
  });

  test.each([
    ['maturity before issue', { maturityDate: '2019-01-01' }, 'maturityDate'],
    ['maturity equals issue', { maturityDate: '2020-01-15' }, 'maturityDate'],
    ['term over 100 years', { maturityDate: '2125-01-15' }, 'maturityDate'],
    ['zero face value', { faceValue: '0' }, 'faceValue'],
    ['negative coupon', { couponRate: '-0.01' }, 'couponRate'],
    ['NaN coupon', { couponRate: NaN }, 'couponRate'],
    ['Infinity face', { faceValue: Infinity }, 'faceValue'],
    ['non numeric string', { faceValue: '1e3abc' }, 'faceValue'],
    ['boolean coupon', { couponRate: true }, 'couponRate'],
    ['fractional frequency', { frequency: 2.5 }, 'frequency'],
    ['frequency as words', { frequency: 'semi' }, 'frequency'],
    ['endOfMonth not boolean', { endOfMonth: 'yes' }, 'endOfMonth'],
    ['id too long', { id: 'x'.repeat(65) }, 'id'],
  ])('rejects %s', (_label, patch, field) => {
    expect(issuesOf(() => validateBond({ ...BASE_BOND, ...patch }))).toContain(field);
  });

  test('rejects non-object payloads', () => {
    expect(() => validateBond(null)).toThrow(ValidationError);
    expect(() => validateBond([1, 2])).toThrow(ValidationError);
    expect(() => validateBond('bond')).toThrow(ValidationError);
  });
});

describe('valuation request validation', () => {
  const bond = validateBond(BASE_BOND);
  test('valuation date must be inside [issue, maturity)', () => {
    expect(() => validateValuationDate('2019-12-31', bond)).toThrow(/before the issue/);
    expect(() => validateValuationDate('2030-01-15', bond)).toThrow(/before the maturity/);
    expect(() => validateValuationDate('2024-02-31', bond)).toThrow(/YYYY-MM-DD/);
    expect(validateValuationDate('2020-01-15', bond)).toBeDefined();
  });

  test('pricing modes', () => {
    expect(validatePricing({ mode: 'yield', yield: '0.05' }).yield.toString()).toBe('0.05');
    expect(validatePricing({ mode: 'curve' }).spreadBps.toString()).toBe('0');
    expect(() => validatePricing({ mode: 'yield', yield: '-0.6' })).toThrow(/pricing.yield/);
    expect(() => validatePricing({ mode: 'price', cleanPrice: '0' })).toThrow(/cleanPrice/);
    expect(() => validatePricing({ mode: 'curve', spreadBps: '9000' })).toThrow(/spreadBps/);
    expect(() => validatePricing({ mode: 'magic' })).toThrow(/pricing.mode/);
    expect(() => validatePricing(undefined)).toThrow(ValidationError);
  });

  test('scenarios default, deduplicate, sort and are bounded', () => {
    expect(validateScenarios(undefined)).toEqual([...DEFAULT_SCENARIOS_BPS]);
    expect(validateScenarios([50, -25, 50, 0])).toEqual([-25, 0, 50]);
    expect(() => validateScenarios([2.5])).toThrow(ValidationError);
    expect(() => validateScenarios([5000])).toThrow(ValidationError);
    expect(() => validateScenarios(new Array(26).fill(1))).toThrow(ValidationError);
  });
});
