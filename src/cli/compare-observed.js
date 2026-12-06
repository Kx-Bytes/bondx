#!/usr/bin/env node
'use strict';
/**
 * Compare observed market prices (e.g. an OSBAP extract) with the model.
 *
 *   node src/cli/compare-observed.js <observed.csv> [--curve <treasury.csv>]
 *
 * observed.csv columns (header names are case-insensitive):
 *   bond_id, date, issue_date, maturity, coupon (decimal, 0.05 = 5%),
 *   frequency, day_count, clean_price (per 100)
 *
 * For each row it reports the yield implied by the observed price, the
 * risk-free (spread = 0) model price on the Treasury curve, and the parallel
 * spread over that curve the market price implies. Observed prices are NOT
 * treated as fair values: the gap reflects credit, liquidity and our curve
 * approximation (see SUBMISSION.md §2).
 */
const fs = require('fs');
const path = require('path');
const { validateBond, validateValuationDate } = require('../core/validation');
const { buildCashFlows, accruedInterest } = require('../core/cashflows');
const { buildDiscountPlan } = require('../core/pricing');
const { solveYield } = require('../core/ytm');
const { dirtyValueOnCurve, solveSpread } = require('../core/curve');
const { parseTreasuryCsv } = require('../market/treasury');
const { createCurve } = require('../core/curve');
const { dec } = require('../core/decimal');
const { toISO } = require('../core/dates');

function readCsv(file) {
  const [head, ...rows] = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  const cols = head.split(',').map((h) => h.trim().toLowerCase());
  return rows.map((line) => Object.fromEntries(line.split(',').map((v, i) => [cols[i], v.trim()])));
}

function main() {
  const file = process.argv[2];
  if (!file) {
    console.error('usage: compare-observed.js <observed.csv> [--curve <treasury.csv>]');
    process.exit(2);
  }
  const ci = process.argv.indexOf('--curve');
  const curveFile = ci === -1 ? path.join(__dirname, '..', '..', 'data', 'treasury_par_yield_curve_sample.csv') : process.argv[ci + 1];
  const curves = parseTreasuryCsv(fs.readFileSync(curveFile, 'utf8'), curveFile).curves.map(createCurve);

  console.log('bond_id,date,observed_clean,implied_ytm_pct,riskfree_model_clean,implied_spread_bps,curve_date');
  for (const row of readCsv(file)) {
    try {
      const bond = validateBond({
        id: row.bond_id,
        faceValue: '100',
        couponRate: row.coupon,
        issueDate: row.issue_date,
        maturityDate: row.maturity,
        frequency: Number(row.frequency),
        dayCount: row.day_count,
      });
      const settle = validateValuationDate(row.date, bond);
      const curve = curves.filter((c) => c.curveDate <= settle).sort((a, b) => b.curveDate - a.curveDate)[0];
      if (!curve) throw new Error('no curve on or before date');
      const { coupons, principal } = buildCashFlows(bond);
      const plan = buildDiscountPlan(bond, coupons, principal, settle);
      const accrued = accruedInterest(bond, coupons, settle).amount;
      const dirtyObs = dec(row.clean_price).add(accrued); // face = 100, so per-100 == amount
      const ytm = solveYield(plan, bond.frequency, dirtyObs, Number(row.coupon) || 0.05).yield;
      const rf = dirtyValueOnCurve(curve, plan, settle, 0).pv.sub(accrued);
      const spread = solveSpread(curve, plan, settle, dirtyObs);
      console.log(
        [row.bond_id, row.date, row.clean_price, (ytm * 100).toFixed(4), rf.toFixed(4), (spread * 1e4).toFixed(1), toISO(curve.curveDate)].join(','),
      );
    } catch (err) {
      console.log(`${row.bond_id},${row.date},ERROR: ${err.message}`);
    }
  }
}

main();
