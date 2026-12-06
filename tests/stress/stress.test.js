'use strict';
/**
 * Stress and adversarial inputs: large out-of-sample batches and extreme but
 * valid bonds must price without NaN/Infinity or crashes; hostile input must be
 * rejected, never mis-priced.
 */
const fs = require('fs');
const path = require('path');
const { createMemoryRepository } = require('../../src/db/memoryRepository');
const { createValuationService } = require('../../src/services/valuationService');
const { generateRequests } = require('../../src/tools/synthetic');
const { BASE_BOND } = require('../helpers');

const CSV = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');
const NUM = /^-?\d+\.\d+$/;

function assertFinite(obj) {
  JSON.stringify(obj, (k, v) => {
    if (typeof v === 'number') expect(Number.isFinite(v)).toBe(true);
    if (typeof v === 'string' && /price|value|yield|duration|convexity|dv01/i.test(k)) expect(v).toMatch(NUM);
    return v;
  });
}

describe('stress and adversarial workloads', () => {
  let service;
  beforeAll(async () => {
    service = createValuationService({ repo: createMemoryRepository() });
    await service.importTreasuryCsv(CSV, 'stress');
  });

  test('1,000 unseen synthetic bonds (all modes/conventions) all price with finite outputs (NFR-04)', async () => {
    const items = generateRequests(1000, { seed: 31337, scenariosBps: [-50, 50] });
    const out = await service.priceBatch(items);
    expect(out.summary).toMatchObject({ total: 1000, succeeded: 1000, failed: 0 });
    out.results.forEach((r) => assertFinite(r.result));
  });

  test.each([
    ['100-year monthly bond (1,200 cash flows)', { maturityDate: '2119-12-15', issueDate: '2020-01-15', frequency: 12 }, { mode: 'yield', yield: '0.05' }],
    ['100% coupon', { couponRate: '1' }, { mode: 'yield', yield: '0.9' }],
    ['tiny face value', { faceValue: '0.01' }, { mode: 'yield', yield: '0.05' }],
    ['maximum face value', { faceValue: '1000000000000' }, { mode: 'yield', yield: '0.05' }],
    ['deeply negative yield', {}, { mode: 'yield', yield: '-0.49' }],
    ['200% yield', {}, { mode: 'yield', yield: '2' }],
    ['deep-discount price', {}, { mode: 'price', cleanPrice: '5' }],
    ['huge premium price', { couponRate: '0.15' }, { mode: 'price', cleanPrice: '190' }],
    ['one day before maturity', {}, { mode: 'yield', yield: '0.05' }, '2030-01-14'],
    ['issue date valuation', {}, { mode: 'yield', yield: '0.05' }, '2020-01-15'],
    ['curve with wide spread', {}, { mode: 'curve', spreadBps: '4999' }],
    ['curve with negative spread', {}, { mode: 'curve', spreadBps: '-300' }],
  ])('%s', async (_label, patch, pricing, valuationDate = '2024-12-13') => {
    const v = await service.price({ bond: { ...BASE_BOND, ...patch }, valuationDate, pricing, scenariosBps: [-200, 200] }, { persist: false });
    assertFinite(v.result);
    expect(Number(v.result.price.dirtyPrice)).toBeGreaterThan(0);
  });

  test('a price implying an impossible yield is rejected, not mis-priced', async () => {
    await expect(
      service.price({ bond: BASE_BOND, valuationDate: '2029-12-01', pricing: { mode: 'price', cleanPrice: '999' } }),
    ).rejects.toMatchObject({ name: 'NumericalError' });
  });

  test('hostile payloads are rejected with validation errors', async () => {
    const hostile = [
      { bond: { ...BASE_BOND, faceValue: '1e400' } },
      { bond: { ...BASE_BOND, couponRate: { $gt: 0 } } },
      { bond: { ...BASE_BOND, issueDate: "2020-01-01'; DROP TABLE bonds;--" } },
      { bond: { ...BASE_BOND, __proto__: { polluted: true } }, valuationDate: '2024-01-01', pricing: { mode: 'yield', yield: '0.05' } },
      { bond: BASE_BOND, valuationDate: '2024-12-13', pricing: { mode: 'yield', yield: '1e-400000' } },
      { bond: BASE_BOND, valuationDate: '2024-12-13', pricing: { mode: 'yield', yield: '0x10' } },
    ];
    const out = await service.priceBatch(hostile);
    // the prototype-pollution attempt is harmless and prices normally; the rest are rejected
    expect(out.summary.failed).toBeGreaterThanOrEqual(4);
    expect({}.polluted).toBeUndefined();
    out.results.filter((r) => !r.ok).forEach((r) => expect(r.error.type).toBe('ValidationError'));
  });
});
