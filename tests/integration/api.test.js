'use strict';
/**
 * HTTP integration tests: the full stack (Express → service → engine →
 * repository) on the in-memory store.
 */
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { createApp } = require('../../src/api/app');
const { createMemoryRepository } = require('../../src/db/memoryRepository');
const { createValuationService } = require('../../src/services/valuationService');
const { BASE_BOND } = require('../helpers');

const CSV = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');
const SAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'sample_bonds.json'), 'utf8'));

function makeApp() {
  const service = createValuationService({ repo: createMemoryRepository(), clock: () => new Date('2026-01-01T00:00:00Z') });
  return createApp({ service, storageKind: 'memory' });
}

describe('REST API', () => {
  let app;
  beforeEach(() => {
    app = makeApp();
  });

  test('health and metadata', async () => {
    const h = await request(app).get('/api/health').expect(200);
    expect(h.body).toMatchObject({ status: 'ok', storage: 'memory', engine: { version: '1.0.0' } });
    const m = await request(app).get('/api/meta').expect(200);
    expect(m.body.dayCounts).toHaveLength(4);
    expect(m.body.pricingModes).toEqual(['yield', 'price', 'curve']);
  });

  test('bond lifecycle: create (deterministic id), view, list, upsert', async () => {
    const created = await request(app).post('/api/bonds').send(BASE_BOND).expect(201);
    expect(created.body.id).toMatch(/^BND-[0-9A-F]{12}$/);
    const again = await request(app).post('/api/bonds').send(BASE_BOND).expect(201);
    expect(again.body.id).toBe(created.body.id);
    await request(app).get(`/api/bonds/${created.body.id}`).expect(200);
    const list = await request(app).get('/api/bonds').expect(200);
    expect(list.body).toHaveLength(1);
    await request(app).get('/api/bonds/NOPE').expect(404);
  });

  test('invalid bond returns 400 with every field issue', async () => {
    const res = await request(app).post('/api/bonds').send({ ...BASE_BOND, frequency: 3, couponRate: 'abc' }).expect(400);
    expect(res.body.error).toBe('ValidationError');
    expect(res.body.issues.map((i) => i.field).sort()).toEqual(['couponRate', 'frequency']);
  });

  test('malformed JSON and unknown endpoints are handled cleanly', async () => {
    const bad = await request(app).post('/api/valuations').set('Content-Type', 'application/json').send('{"bond":').expect(400);
    expect(bad.body.message).toMatch(/not valid JSON/);
    await request(app).get('/api/unknown').expect(404);
  });

  test('market data import as raw CSV and as JSON, then retrieval', async () => {
    const r1 = await request(app).post('/api/market-data/treasury').set('Content-Type', 'text/csv').send(CSV).expect(201);
    expect(r1.body.imported).toBe(4);
    const r2 = await request(app).post('/api/market-data/treasury').send({ csv: CSV, source: 'json-upload' }).expect(201);
    expect(r2.body.imported).toBe(4);
    const curves = await request(app).get('/api/market-data/curves').expect(200);
    expect(curves.body.length).toBeGreaterThanOrEqual(4);
    const one = await request(app).get('/api/market-data/curves/2024-12-13').expect(200);
    expect(one.body.points.length).toBe(13);
    await request(app).get('/api/market-data/curves/1999-01-01').expect(404);
    await request(app).get('/api/market-data/curves/garbage').expect(400);
    await request(app).post('/api/market-data/treasury').send({ csv: '' }).expect(422);
  });

  test('single valuation by stored bond id returns price, risk, cash flows, scenarios and audit', async () => {
    const { body: bond } = await request(app).post('/api/bonds').send(BASE_BOND);
    const res = await request(app)
      .post('/api/valuations')
      .send({ bondId: bond.id, valuationDate: '2024-03-10', pricing: { mode: 'yield', yield: '0.06' } })
      .expect(200);
    const { result, audit, id } = res.body;
    expect(id).toBe(1);
    expect(result.price.cleanPrice).toBe('95.1201087355');
    expect(result.cashFlows).toHaveLength(20);
    expect(result.scenarios).toHaveLength(6);
    expect(audit).toMatchObject({ engineVersion: '1.0.0', computedAt: '2026-01-01T00:00:00.000Z', marketData: null });
    expect(audit.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(audit.conventions.dayCount).toBe('ACT/ACT');

    const list = await request(app).get('/api/valuations').expect(200);
    expect(list.body[0]).toMatchObject({ id: 1, bondId: bond.id, inputHash: audit.inputHash });
    const stored = await request(app).get('/api/valuations/1').expect(200);
    expect(stored.body.result.audit.resultHash).toBe(audit.resultHash);
  });

  test('same request twice -> same input and result hashes (determinism through the API)', async () => {
    const body = { bond: BASE_BOND, valuationDate: '2024-03-10', pricing: { mode: 'price', cleanPrice: '97.5' } };
    const a = await request(app).post('/api/valuations?persist=false').send(body).expect(200);
    const b = await request(app).post('/api/valuations?persist=false').send(body).expect(200);
    expect(a.body.audit.inputHash).toBe(b.body.audit.inputHash);
    expect(a.body.audit.resultHash).toBe(b.body.audit.resultHash);
    expect(a.body.id).toBeUndefined();
  });

  test('curve pricing records market-data provenance; missing curve -> 422', async () => {
    const body = { bond: BASE_BOND, valuationDate: '2024-12-20', pricing: { mode: 'curve', spreadBps: 120 } };
    const missing = await request(app).post('/api/valuations').send(body).expect(422);
    expect(missing.body.error).toBe('MarketDataError');

    await request(app).post('/api/market-data/treasury').set('Content-Type', 'text/csv').send(CSV);
    const res = await request(app).post('/api/valuations').send(body).expect(200);
    expect(res.body.audit.marketData).toMatchObject({ curveDate: '2024-12-13' });
    expect(res.body.audit.marketData.checksum).toMatch(/^[0-9a-f]{64}$/);
    const exact = await request(app)
      .post('/api/valuations')
      .send({ ...body, pricing: { mode: 'curve', curveDate: '2024-06-14' } })
      .expect(200);
    expect(exact.body.result.curve.curveDate).toBe('2024-06-14');
  });

  test('batch: valid records priced, invalid records isolated with reasons (FR-11)', async () => {
    await request(app).post('/api/market-data/treasury').set('Content-Type', 'text/csv').send(CSV);
    const res = await request(app).post('/api/valuations/batch?persist=true').send({ items: SAMPLE.items }).expect(200);
    expect(res.body.summary).toMatchObject({ total: 13, succeeded: 10, failed: 3 });
    const failed = res.body.results.filter((r) => !r.ok).map((r) => r.bondId);
    expect(failed).toEqual(['BAD-DATES', 'BAD-CONVENTION', 'NO-CURVE']);
    expect(res.body.results.filter((r) => r.ok).every((r) => typeof r.id === 'number')).toBe(true);
  });

  test('batch input limits are enforced', async () => {
    await request(app).post('/api/valuations/batch').send({ items: [] }).expect(400);
    await request(app).post('/api/valuations/batch').send({ items: 'nope' }).expect(400);
    await request(app).post('/api/valuations/batch').send({ items: [null, 42] }).expect(200);
  });
});
