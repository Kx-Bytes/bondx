#!/usr/bin/env node
'use strict';
/**
 * Price an arbitrary (out-of-sample) batch file without the HTTP server.
 *
 *   node src/cli/price-file.js <requests.json> [--curve <treasury.csv>] [--out <results.json>]
 *
 * requests.json: either an array of valuation requests or { "items": [...] },
 * using the same schema as POST /api/valuations/batch.
 */
const fs = require('fs');
const { createMemoryRepository } = require('../db/memoryRepository');
const { createValuationService } = require('../services/valuationService');

function arg(name) {
  const i = process.argv.indexOf(name);
  return i === -1 ? undefined : process.argv[i + 1];
}

async function main() {
  const file = process.argv[2];
  if (!file || file.startsWith('--')) {
    console.error('usage: price-file.js <requests.json> [--curve <treasury.csv>] [--out <results.json>]');
    process.exit(2);
  }
  const service = createValuationService({ repo: createMemoryRepository() });
  const curveFile = arg('--curve');
  if (curveFile) {
    const r = await service.importTreasuryCsv(fs.readFileSync(curveFile, 'utf8'), `File: ${curveFile}`);
    console.error(`imported ${r.imported} curve(s), rejected ${r.rejected.length} row(s)`);
  }
  const body = JSON.parse(fs.readFileSync(file, 'utf8'));
  const items = Array.isArray(body) ? body : body.items;
  const out = await service.priceBatch(items, { persist: false });
  const text = JSON.stringify(out, null, 2);
  const outFile = arg('--out');
  if (outFile) fs.writeFileSync(outFile, text);
  else process.stdout.write(`${text}\n`);
  console.error(`priced ${out.summary.succeeded}/${out.summary.total} in ${out.summary.elapsedMs} ms`);
}

main().catch((err) => {
  console.error(err.message);
  process.exit(1);
});
