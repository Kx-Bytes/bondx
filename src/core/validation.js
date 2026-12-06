'use strict';
/**
 * Input validation and normalisation (FR-01, NFR-05).
 *
 * Every public entry point validates first and collects *all* problems before
 * failing, so a user sees every bad field at once. Numbers may be supplied as
 * JSON numbers or numeric strings; strings are preferred because they reach
 * decimal.js without passing through binary floating point.
 */
const { D } = require('./decimal');
const { parseISO, toISO } = require('./dates');
const { normalizeDayCount, SUPPORTED_DAY_COUNTS } = require('./daycount');
const { ValidationError } = require('./errors');

const SUPPORTED_FREQUENCIES = [1, 2, 4, 12];
const MAX_TERM_YEARS = 100;
const MAX_FACE = new D('1e12');
const NUMERIC_RE = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

function parseDecimal(value, field, issues) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      issues.push({ field, message: 'must be a finite number' });
      return null;
    }
    return new D(String(value));
  }
  if (typeof value === 'string' && NUMERIC_RE.test(value.trim())) return new D(value.trim());
  issues.push({ field, message: 'must be a number or numeric string' });
  return null;
}

function parseDate(value, field, issues) {
  const serial = parseISO(value);
  if (serial === null) issues.push({ field, message: 'must be a valid date in YYYY-MM-DD format' });
  return serial;
}

/**
 * Validate raw bond terms and return a normalised, frozen bond object.
 * @throws {ValidationError}
 */
function validateBond(raw) {
  const issues = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new ValidationError({ field: 'bond', message: 'must be an object' });
  }

  for (const f of ['faceValue', 'couponRate', 'issueDate', 'maturityDate', 'frequency', 'dayCount']) {
    if (raw[f] === undefined || raw[f] === null || raw[f] === '') issues.push({ field: f, message: 'is required' });
  }
  if (issues.length) throw new ValidationError(issues);

  const faceValue = parseDecimal(raw.faceValue, 'faceValue', issues);
  if (faceValue && (faceValue.lte(0) || faceValue.gt(MAX_FACE))) {
    issues.push({ field: 'faceValue', message: 'must be greater than 0 and at most 1e12' });
  }

  const couponRate = parseDecimal(raw.couponRate, 'couponRate', issues);
  if (couponRate && (couponRate.lt(0) || couponRate.gt(1))) {
    issues.push({ field: 'couponRate', message: 'must be an annual decimal rate between 0 and 1 (e.g. 0.05 for 5%)' });
  }

  const issueDate = parseDate(raw.issueDate, 'issueDate', issues);
  const maturityDate = parseDate(raw.maturityDate, 'maturityDate', issues);
  if (issueDate !== null && maturityDate !== null) {
    if (maturityDate <= issueDate) issues.push({ field: 'maturityDate', message: 'must be after issueDate' });
    else if (maturityDate - issueDate > MAX_TERM_YEARS * 366) {
      issues.push({ field: 'maturityDate', message: `term must not exceed ${MAX_TERM_YEARS} years` });
    }
  }

  const frequency = Number(raw.frequency);
  if (!SUPPORTED_FREQUENCIES.includes(frequency) || String(raw.frequency).trim() !== String(frequency)) {
    issues.push({ field: 'frequency', message: `must be one of ${SUPPORTED_FREQUENCIES.join(', ')} (payments per year)` });
  }

  const dayCount = normalizeDayCount(raw.dayCount);
  if (!dayCount) issues.push({ field: 'dayCount', message: `must be one of ${SUPPORTED_DAY_COUNTS.join(', ')}` });

  if (raw.endOfMonth !== undefined && typeof raw.endOfMonth !== 'boolean') {
    issues.push({ field: 'endOfMonth', message: 'must be a boolean when supplied' });
  }
  if (raw.id !== undefined && (typeof raw.id !== 'string' || raw.id.length === 0 || raw.id.length > 64)) {
    issues.push({ field: 'id', message: 'must be a non-empty string of at most 64 characters' });
  }
  if (raw.name !== undefined && (typeof raw.name !== 'string' || raw.name.length > 200)) {
    issues.push({ field: 'name', message: 'must be a string of at most 200 characters' });
  }

  if (issues.length) throw new ValidationError(issues);

  return Object.freeze({
    id: raw.id,
    name: raw.name,
    faceValue,
    couponRate,
    issueDate,
    maturityDate,
    frequency,
    dayCount,
    endOfMonth: raw.endOfMonth, // undefined => auto (see schedule.js)
  });
}

/** Plain JSON view of a normalised bond (used for storage, hashing and responses). */
function bondToJSON(bond) {
  const out = {
    faceValue: bond.faceValue.toString(),
    couponRate: bond.couponRate.toString(),
    issueDate: toISO(bond.issueDate),
    maturityDate: toISO(bond.maturityDate),
    frequency: bond.frequency,
    dayCount: bond.dayCount,
  };
  if (bond.endOfMonth !== undefined) out.endOfMonth = bond.endOfMonth;
  if (bond.id !== undefined) out.id = bond.id;
  if (bond.name !== undefined) out.name = bond.name;
  return out;
}

/** Valuation date must fall in [issueDate, maturityDate). */
function validateValuationDate(raw, bond) {
  const issues = [];
  const serial = parseDate(raw, 'valuationDate', issues);
  if (serial !== null && bond) {
    if (serial < bond.issueDate) issues.push({ field: 'valuationDate', message: 'must not be before the issue date' });
    if (serial >= bond.maturityDate) {
      issues.push({ field: 'valuationDate', message: 'must be before the maturity date (bond has no remaining cash flows)' });
    }
  }
  if (issues.length) throw new ValidationError(issues);
  return serial;
}

const MAX_SHIFT_BPS = 2000;
const DEFAULT_SCENARIOS_BPS = Object.freeze([-100, -50, -25, 25, 50, 100]);

/**
 * Validate the pricing instruction:
 *   { mode: 'yield', yield }            price from a yield to maturity
 *   { mode: 'price', cleanPrice }       solve YTM from a clean price per 100
 *   { mode: 'curve', curveDate, spreadBps }  discount on a Treasury curve + spread
 */
function validatePricing(raw) {
  const issues = [];
  if (!raw || typeof raw !== 'object') throw new ValidationError({ field: 'pricing', message: 'must be an object' });
  const mode = raw.mode;
  const out = { mode };
  if (mode === 'yield') {
    const y = parseDecimal(raw.yield, 'pricing.yield', issues);
    if (y && (y.lte(-0.5) || y.gt(2))) issues.push({ field: 'pricing.yield', message: 'must be a decimal rate in (-0.5, 2]' });
    out.yield = y;
  } else if (mode === 'price') {
    const p = parseDecimal(raw.cleanPrice, 'pricing.cleanPrice', issues);
    if (p && (p.lte(0) || p.gt(1000))) issues.push({ field: 'pricing.cleanPrice', message: 'must be a clean price per 100 face in (0, 1000]' });
    out.cleanPrice = p;
  } else if (mode === 'curve') {
    if (raw.curveDate !== undefined) out.curveDate = parseDate(raw.curveDate, 'pricing.curveDate', issues);
    const s = raw.spreadBps === undefined ? new D(0) : parseDecimal(raw.spreadBps, 'pricing.spreadBps', issues);
    if (s && s.abs().gt(5000)) issues.push({ field: 'pricing.spreadBps', message: 'must be within ±5000 bps' });
    out.spreadBps = s;
  } else {
    issues.push({ field: 'pricing.mode', message: "must be one of 'yield', 'price', 'curve'" });
  }
  if (issues.length) throw new ValidationError(issues);
  return out;
}

function validateScenarios(raw) {
  if (raw === undefined || raw === null) return [...DEFAULT_SCENARIOS_BPS];
  if (!Array.isArray(raw) || raw.length > 25) {
    throw new ValidationError({ field: 'scenariosBps', message: 'must be an array of at most 25 basis-point shifts' });
  }
  const issues = [];
  const shifts = raw.map((v, i) => {
    const n = Number(v);
    if (!Number.isInteger(n) || Math.abs(n) > MAX_SHIFT_BPS) {
      issues.push({ field: `scenariosBps[${i}]`, message: `must be an integer within ±${MAX_SHIFT_BPS}` });
    }
    return n;
  });
  if (issues.length) throw new ValidationError(issues);
  return [...new Set(shifts)].sort((a, b) => a - b);
}

module.exports = {
  SUPPORTED_FREQUENCIES,
  DEFAULT_SCENARIOS_BPS,
  validateBond,
  bondToJSON,
  validateValuationDate,
  validatePricing,
  validateScenarios,
  parseDecimal,
};
