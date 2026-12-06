'use strict';
/**
 * Auditability helpers (NFR-02, NFR-09): canonical hashing and engine identity.
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const pkg = require('../../package.json');

/** JSON with recursively sorted object keys: a stable byte representation. */
function canonicalJSON(value) {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJSON).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJSON(value[k])}`).join(',')}}`;
}

function sha256(value) {
  const text = typeof value === 'string' ? value : canonicalJSON(value);
  return crypto.createHash('sha256').update(text).digest('hex');
}

function readGitCommit() {
  if (process.env.GIT_COMMIT) return process.env.GIT_COMMIT;
  try {
    const root = path.join(__dirname, '..', '..');
    const head = fs.readFileSync(path.join(root, '.git', 'HEAD'), 'utf8').trim();
    if (!head.startsWith('ref:')) return head;
    const ref = head.slice(5).trim();
    const refFile = path.join(root, '.git', ref);
    if (fs.existsSync(refFile)) return fs.readFileSync(refFile, 'utf8').trim();
    const packed = fs.readFileSync(path.join(root, '.git', 'packed-refs'), 'utf8');
    const line = packed.split('\n').find((l) => l.endsWith(` ${ref}`));
    return line ? line.split(' ')[0] : 'unknown';
  } catch {
    return 'unknown';
  }
}

const ENGINE = Object.freeze({ name: 'bondx-engine', version: pkg.version, gitCommit: readGitCommit() });

const CONVENTIONS = Object.freeze({
  schedule: 'backward from maturity, unadjusted dates, short front stub when irregular',
  calendar: 'none (no business-day adjustment)',
  settlement: 'T+0 (settlement = valuation date); flows on the settlement date are excluded',
  compounding: 'periodic at coupon frequency (street convention)',
  accrual: 'linear within coupon period under the bond day count',
  quoting: 'prices per 100 face; clean = dirty - accrued',
  arithmetic: 'decimal.js, 34 significant digits, ROUND_HALF_EVEN at output only (10 dp; DF 12 dp)',
});

module.exports = { canonicalJSON, sha256, ENGINE, CONVENTIONS };
