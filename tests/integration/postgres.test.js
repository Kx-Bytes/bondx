'use strict';
/**
 * PostgreSQL repository tests.
 *  - Always: against pg-mem (an in-process PostgreSQL emulator), so the SQL is
 *    exercised in CI without infrastructure.
 *  - Additionally, against a real server when TEST_DATABASE_URL is set
 *    (e.g. `make test-pg` / docker compose).
 */
const fs = require('fs');
const path = require('path');
const { newDb } = require('pg-mem');
const { createPostgresRepository } = require('../../src/db/postgresRepository');
const { createValuationService } = require('../../src/services/valuationService');
const { BASE_BOND } = require('../helpers');

const CSV = fs.readFileSync(path.join(__dirname, '..', '..', 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');

async function pgMemPool() {
  const db = newDb({ noAstCoverageCheck: true });
  const { Pool } = db.adapters.createPg();
  return new Pool();
}

async function realPool() {
  const pg = require('pg');
  pg.types.setTypeParser(1082, (v) => v);
  const pool = new pg.Pool({ connectionString: process.env.TEST_DATABASE_URL });
  for (const t of ['valuations', 'market_rates', 'bonds']) await pool.query(`DROP TABLE IF EXISTS ${t}`);
  return pool;
}

const targets = [['pg-mem', pgMemPool]];
if (process.env.TEST_DATABASE_URL) targets.push(['real PostgreSQL', realPool]);

describe.each(targets)('PostgreSQL repository (%s)', (_name, makePool) => {
  let repo;
  let service;
  beforeAll(async () => {
    repo = createPostgresRepository(await makePool());
    await repo.init();
    await repo.init(); // idempotent schema
    service = createValuationService({ repo });
  });
  afterAll(async () => {
    await repo.close();
  });

  test('bonds round-trip and upsert', async () => {
    const saved = await service.registerBond({ ...BASE_BOND, id: 'PG-1', name: 'first' });
    expect(saved.id).toBe('PG-1');
    await service.registerBond({ ...BASE_BOND, id: 'PG-1', name: 'renamed' });
    const got = await service.getBond('PG-1');
    expect(got).toMatchObject({ id: 'PG-1', name: 'renamed', couponRate: '0.05', dayCount: 'ACT/ACT' });
    expect(await service.getBond('missing')).toBeNull();
    expect((await service.listBonds()).length).toBe(1);
  });

  test('market rates are stored exactly and curves resolved by date', async () => {
    const r = await service.importTreasuryCsv(CSV, 'pg-test');
    expect(r.imported).toBe(4);
    await service.importTreasuryCsv(CSV, 'pg-test'); // re-import replaces, no duplicates
    const curve = await repo.findCurve({ curveDate: '2024-12-13' });
    expect(curve.points).toHaveLength(13);
    expect(Number(curve.points[0].rate)).toBeCloseTo(0.0433, 12);
    const asOf = await repo.findCurve({ onOrBefore: '2024-07-01' });
    expect(asOf.curveDate).toBe('2024-06-14');
    expect(await repo.findCurve({ onOrBefore: '2020-01-01' })).toBeNull();
    const list = await repo.listCurves();
    expect(list.map((c) => c.tenors)).toEqual([13, 13, 13, 13]);
  });

  test('valuations are persisted with full audit metadata', async () => {
    const v = await service.price({
      bondId: 'PG-1',
      valuationDate: '2024-12-20',
      pricing: { mode: 'curve', spreadBps: '75' },
    });
    expect(v.id).toBeGreaterThan(0);
    const [row] = await repo.listValuations(1);
    expect(row).toMatchObject({
      bondId: 'PG-1',
      valuationDate: '2024-12-20',
      pricingMode: 'curve',
      inputHash: v.audit.inputHash,
      marketDate: '2024-12-13',
      marketSource: 'pg-test',
    });
    const full = await repo.getValuation(v.id);
    expect(full.result.result.price.cleanPrice).toBe(v.result.price.cleanPrice);
    expect(await repo.getValuation(999999)).toBeNull();
  });
});
