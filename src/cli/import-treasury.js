#!/usr/bin/env node
'use strict';
/**
 * Import a Treasury par-yield CSV (as downloaded from home.treasury.gov) into
 * the configured store (PostgreSQL when DATABASE_URL is set).
 *
 *   node src/cli/import-treasury.js <file.csv> [source label]
 */
const fs = require('fs');
const { createRepository } = require('../db');
const { createValuationService } = require('../services/valuationService');

async function main() {
  const [file, source] = process.argv.slice(2);
  if (!file) {
    console.error('usage: import-treasury.js <file.csv> [source label]');
    process.exit(2);
  }
  const repo = await createRepository();
  const service = createValuationService({ repo });
  const r = await service.importTreasuryCsv(fs.readFileSync(file, 'utf8'), source || `U.S. Treasury CSV: ${file}`);
  console.log(`imported ${r.imported} curve(s) into ${repo.kind}; rejected ${r.rejected.length} row(s)`);
  r.rejected.slice(0, 20).forEach((x) => console.log(`  line ${x.line}: ${x.reason}`));
  await repo.close();
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
