#!/usr/bin/env node
'use strict';
/**
 * Performance benchmarks (NFR-03, NFR-04). Measures, never assumes.
 *
 *   node benchmarks/benchmark.js [--quick]
 *
 * 1. Single-bond latency per pricing mode (full analytics: cash flows, accrued,
 *    YTM, duration, convexity, 6 scenarios, audit hashing): p50/p95/p99/max.
 * 2. Batch throughput: 1,000 and 10,000 synthetic bonds (mixed modes),
 *    pricing + risk (no scenarios) and full analytics.
 * Writes benchmarks/results.json together with the environment description.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createMemoryRepository } = require('../src/db/memoryRepository');
const { createValuationService } = require('../src/services/valuationService');
const { generateRequests } = require('../src/tools/synthetic');

const QUICK = process.argv.includes('--quick');
const CURVE_CSV = fs.readFileSync(path.join(__dirname, '..', 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');

function percentile(sorted, p) {
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1);
  return sorted[Math.max(0, idx)];
}

function stats(samples) {
  const s = [...samples].sort((a, b) => a - b);
  const mean = s.reduce((a, b) => a + b, 0) / s.length;
  const r = (x) => Number(x.toFixed(3));
  return { n: s.length, mean: r(mean), p50: r(percentile(s, 50)), p95: r(percentile(s, 95)), p99: r(percentile(s, 99)), max: r(s[s.length - 1]) };
}

async function main() {
  const service = createValuationService({ repo: createMemoryRepository() });
  await service.importTreasuryCsv(CURVE_CSV, 'benchmark');

  // Warm-up (JIT) — excluded from measurements.
  for (const req of generateRequests(200, { seed: 1 })) await service.price(req, { persist: false });

  const results = { single: {}, batch: [] };
  const nSingle = QUICK ? 200 : 1000;
  for (const mode of ['yield', 'price', 'curve']) {
    const reqs = generateRequests(nSingle, { seed: 7, modes: [mode] });
    const samples = [];
    for (const req of reqs) {
      const t0 = process.hrtime.bigint();
      await service.price(req, { persist: false });
      samples.push(Number(process.hrtime.bigint() - t0) / 1e6);
    }
    results.single[mode] = stats(samples);
  }

  const sizes = QUICK ? [1000] : [1000, 10000];
  for (const size of sizes) {
    for (const [label, scenariosBps] of [['pricing + risk', []], ['full analytics (6 scenarios)', undefined]]) {
      const items = generateRequests(size, { seed: 99, scenariosBps });
      const t0 = process.hrtime.bigint();
      const out = await service.priceBatch(items, { persist: false });
      const ms = Number(process.hrtime.bigint() - t0) / 1e6;
      results.batch.push({
        bonds: size,
        workload: label,
        succeeded: out.summary.succeeded,
        failed: out.summary.failed,
        totalMs: Number(ms.toFixed(1)),
        throughputPerSec: Number(((size / ms) * 1000).toFixed(1)),
        meanMsPerBond: Number((ms / size).toFixed(3)),
      });
    }
  }

  const env = {
    node: process.version,
    platform: `${os.platform()} ${os.release()} ${os.arch()}`,
    cpu: os.cpus()[0].model,
    logicalCpus: os.cpus().length,
    memoryGb: Number((os.totalmem() / 1024 ** 3).toFixed(1)),
    singleThreaded: true,
    storage: 'in-memory (persistence excluded from timings)',
    dataset: 'seeded synthetic bonds (src/tools/synthetic.js), valuation date 2024-12-13, terms 2–30y, all day counts and frequencies',
    timestamp: new Date().toISOString(),
  };
  const report = { environment: env, singleBondLatencyMs: results.single, batch: results.batch };
  fs.writeFileSync(path.join(__dirname, 'results.json'), JSON.stringify(report, null, 2));

  console.log(`Environment: ${env.cpu} x${env.logicalCpus}, ${env.memoryGb} GB, Node ${env.node}\n`);
  console.log('Single-bond latency (ms), full analytics incl. 6 scenarios + audit hashing');
  console.log('| mode  |    n |  p50 |  p95 |  p99 |  max |');
  console.log('|-------|------|------|------|------|------|');
  for (const [m, s] of Object.entries(results.single)) {
    console.log(`| ${m.padEnd(5)} | ${String(s.n).padStart(4)} | ${s.p50.toFixed(2)} | ${s.p95.toFixed(2)} | ${s.p99.toFixed(2)} | ${s.max.toFixed(2)} |`);
  }
  console.log('\nBatch (mixed modes, single thread)');
  console.log('| bonds | workload | total ms | bonds/s | ms/bond |');
  console.log('|-------|----------|----------|---------|---------|');
  for (const b of results.batch) {
    console.log(`| ${b.bonds} | ${b.workload} | ${b.totalMs} | ${b.throughputPerSec} | ${b.meanMsPerBond} |`);
  }
  const worstP99 = Math.max(...Object.values(results.single).map((s) => s.p99));
  console.log(`\nNFR-03 (<100 ms single bond): ${worstP99 < 100 ? 'PASS' : 'FAIL'} (worst p99 ${worstP99.toFixed(2)} ms)`);
  const b1k = results.batch.find((b) => b.bonds === 1000);
  console.log(`NFR-04 (1,000-bond batch): ${b1k.succeeded === 1000 ? 'PASS' : 'FAIL'} (${b1k.totalMs} ms, ${b1k.throughputPerSec} bonds/s)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
