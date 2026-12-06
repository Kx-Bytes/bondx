#!/usr/bin/env node
'use strict';
/**
 * End-to-end sample evaluation (the `make run` smoke path).
 *   1. import the sample Treasury curve      (FR-02)
 *   2. register the sample bonds              (FR-01)
 *   3. batch-price every record, persisting the audit trail (FR-05 … FR-11, NFR-09)
 *   4. print a summary table and write out/sample-results.json
 * Exits non-zero if a record that should price fails or a bad record is accepted.
 */
const fs = require('fs');
const path = require('path');
const { createRepository } = require('../db');
const { createValuationService } = require('../services/valuationService');

const ROOT = path.join(__dirname, '..', '..');
const EXPECTED_REJECTIONS = new Set(['BAD-DATES', 'BAD-CONVENTION', 'NO-CURVE']);

function pad(v, n) {
  const s = String(v ?? '');
  return s.length >= n ? s.slice(0, n) : s + ' '.repeat(n - s.length);
}

async function main() {
  const repo = await createRepository();
  const service = createValuationService({ repo });

  const csv = fs.readFileSync(path.join(ROOT, 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');
  const imported = await service.importTreasuryCsv(csv, 'Sample: Treasury par yield curve layout (illustrative)');
  console.log(`Imported ${imported.imported} curve(s): ${imported.dates.join(', ')}  [storage: ${repo.kind}]`);

  const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample_bonds.json'), 'utf8'));
  let registered = 0;
  for (const item of sample.items) {
    try {
      await service.registerBond(item.bond);
      registered += 1;
    } catch {
      /* invalid sample bonds are expected to fail here and again in the batch */
    }
  }
  console.log(`Registered ${registered} valid bond(s) of ${sample.items.length} records\n`);

  const { summary, results } = await service.priceBatch(sample.items, { persist: true });

  console.log(
    `${pad('BOND', 20)}${pad('MODE', 7)}${pad('CLEAN', 14)}${pad('DIRTY', 14)}${pad('ACCRUED', 11)}${pad('YTM %', 10)}${pad('MOD DUR', 10)}${pad('CONVEX', 10)}`,
  );
  const problems = [];
  for (const r of results) {
    const id = r.bondId || `#${r.index}`;
    if (r.ok) {
      const p = r.result.price;
      console.log(
        `${pad(id, 20)}${pad(r.result.pricingMode, 7)}${pad(Number(p.cleanPrice).toFixed(6), 14)}${pad(Number(p.dirtyPrice).toFixed(6), 14)}` +
          `${pad(Number(p.accruedInterest).toFixed(5), 11)}${pad((Number(r.result.yieldToMaturity) * 100).toFixed(4), 10)}` +
          `${pad(Number(r.result.risk.modifiedDuration).toFixed(4), 10)}${pad(Number(r.result.risk.convexity).toFixed(3), 10)}`,
      );
      if (EXPECTED_REJECTIONS.has(id)) problems.push(`${id} should have been rejected`);
    } else {
      console.log(`${pad(id, 20)}REJECTED  ${r.error.type}: ${r.error.message}`);
      if (!EXPECTED_REJECTIONS.has(id)) problems.push(`${id} failed unexpectedly: ${r.error.message}`);
    }
  }
  console.log(
    `\nBatch: ${summary.succeeded} priced, ${summary.failed} rejected in ${summary.elapsedMs} ms ` +
      `(${summary.throughputPerSec} records/s). Audit records persisted: ${results.filter((r) => r.id).length}`,
  );

  const outDir = path.join(ROOT, 'out');
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'sample-results.json'), JSON.stringify({ summary, results }, null, 2));
  console.log(`Full results with cash flows, scenarios and audit metadata: out/sample-results.json`);

  await repo.close();
  if (problems.length) {
    console.error(`\nSAMPLE CHECK FAILED:\n - ${problems.join('\n - ')}`);
    process.exit(1);
  }
  console.log('Sample evaluation: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
