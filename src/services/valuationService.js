'use strict';
/**
 * Application service: validation → market data → engine → audit → persistence.
 * This is the only layer that talks to both the engine and the repository.
 */
const { toISO, parseISO } = require('../core/dates');
const {
  validateBond,
  bondToJSON,
  validateValuationDate,
  validatePricing,
  validateScenarios,
} = require('../core/validation');
const { valueBond } = require('../core/engine');
const { createCurve } = require('../core/curve');
const { ValidationError, MarketDataError } = require('../core/errors');
const { parseTreasuryCsv } = require('../market/treasury');
const { sha256, ENGINE, CONVENTIONS } = require('../audit/audit');

const MAX_BATCH = 10000;

function pricingToJSON(p) {
  const out = { mode: p.mode };
  if (p.mode === 'yield') out.yield = p.yield.toString();
  if (p.mode === 'price') out.cleanPrice = p.cleanPrice.toString();
  if (p.mode === 'curve') {
    out.spreadBps = p.spreadBps.toString();
    if (p.curveDate !== undefined) out.curveDate = toISO(p.curveDate);
  }
  return out;
}

function curveToJSON(curve) {
  return {
    curveDate: toISO(curve.curveDate),
    source: curve.source,
    points: curve.points.map((p) => ({ tenorYears: p.tenorYears.toString(), rate: p.rate.toString() })),
  };
}

function curveFromJSON(json) {
  return createCurve({ curveDate: parseISO(json.curveDate), source: json.source, points: json.points });
}

function createValuationService({ repo, clock = () => new Date() }) {
  async function resolveBond(request) {
    if (request.bond !== undefined) return validateBond(request.bond);
    if (typeof request.bondId === 'string') {
      const stored = await repo.getBond(request.bondId);
      if (!stored) throw new ValidationError({ field: 'bondId', message: `bond "${request.bondId}" not found` });
      return validateBond(stored);
    }
    throw new ValidationError({ field: 'bond', message: 'either bond terms or bondId is required' });
  }

  async function resolveCurve(pricing, settlement, cache) {
    if (pricing.mode !== 'curve') return null;
    const key = pricing.curveDate !== undefined ? `exact:${pricing.curveDate}` : `asof:${settlement}`;
    if (cache && cache.has(key)) return cache.get(key);
    const stored = await repo.findCurve(
      pricing.curveDate !== undefined ? { curveDate: toISO(pricing.curveDate) } : { onOrBefore: toISO(settlement) },
    );
    if (!stored) {
      throw new MarketDataError(
        pricing.curveDate !== undefined
          ? `No market curve stored for ${toISO(pricing.curveDate)}`
          : `No market curve stored on or before ${toISO(settlement)}; import Treasury data first`,
      );
    }
    const curve = curveFromJSON(stored);
    if (cache) cache.set(key, curve);
    return curve;
  }

  /** Validate, price and audit one request. Does not persist. */
  async function evaluate(request, cache) {
    if (!request || typeof request !== 'object') throw new ValidationError({ message: 'request must be an object' });
    const started = process.hrtime.bigint();
    const bond = await resolveBond(request);
    const settlement = validateValuationDate(request.valuationDate, bond);
    const pricing = validatePricing(request.pricing);
    const scenariosBps = validateScenarios(request.scenariosBps);
    const curve = await resolveCurve(pricing, settlement, cache);

    const result = valueBond({ bond, settlement, pricing, scenariosBps, curve });

    const bondJSON = bondToJSON(bond);
    const marketData = curve
      ? { source: curve.source, curveDate: toISO(curve.curveDate), checksum: sha256(curveToJSON(curve)) }
      : null;
    const normalizedRequest = {
      bond: bondJSON,
      valuationDate: toISO(settlement),
      pricing: pricingToJSON(pricing),
      scenariosBps,
    };
    const audit = {
      engine: ENGINE.name,
      engineVersion: ENGINE.version,
      gitCommit: ENGINE.gitCommit,
      inputHash: sha256({ ...normalizedRequest, marketData, engineVersion: ENGINE.version }),
      resultHash: sha256(result),
      conventions: { dayCount: bond.dayCount, frequency: bond.frequency, ...CONVENTIONS },
      marketData,
      computedAt: clock().toISOString(),
      computeTimeMs: Number(process.hrtime.bigint() - started) / 1e6,
    };
    return { bondId: bond.id || null, request: normalizedRequest, result, audit };
  }

  function toRecord(v) {
    return {
      bondId: v.bondId,
      valuationDate: v.request.valuationDate,
      pricingMode: v.request.pricing.mode,
      inputHash: v.audit.inputHash,
      resultHash: v.audit.resultHash,
      engineVersion: v.audit.engineVersion,
      gitCommit: v.audit.gitCommit,
      marketSource: v.audit.marketData && v.audit.marketData.source,
      marketDate: v.audit.marketData && v.audit.marketData.curveDate,
      request: v.request,
      result: { result: v.result, audit: v.audit },
    };
  }

  return {
    async registerBond(raw) {
      const bond = validateBond(raw);
      const json = bondToJSON(bond);
      if (!json.id) json.id = `BND-${sha256({ ...json, name: undefined }).slice(0, 12).toUpperCase()}`;
      return repo.saveBond(json);
    },
    getBond: (id) => repo.getBond(id),
    listBonds: () => repo.listBonds(),

    async importTreasuryCsv(text, source) {
      const { curves, rejected } = parseTreasuryCsv(text, source || undefined);
      for (const c of curves) await repo.saveCurve(curveToJSON(createCurve(c)));
      return { imported: curves.length, dates: curves.map((c) => toISO(c.curveDate)), rejected };
    },
    listCurves: () => repo.listCurves(),
    async getCurve(date) {
      if (parseISO(date) === null) throw new ValidationError({ field: 'date', message: 'must be YYYY-MM-DD' });
      return repo.findCurve({ curveDate: date });
    },

    async price(request, { persist = true } = {}) {
      const v = await evaluate(request);
      if (persist) [v.id] = await repo.saveValuations([toRecord(v)]);
      return v;
    },

    /** Price many records; one bad record never fails the batch (FR-11). */
    async priceBatch(items, { persist = false } = {}) {
      if (!Array.isArray(items)) throw new ValidationError({ field: 'items', message: 'must be an array' });
      if (items.length === 0 || items.length > MAX_BATCH) {
        throw new ValidationError({ field: 'items', message: `must contain between 1 and ${MAX_BATCH} records` });
      }
      const cache = new Map();
      const started = process.hrtime.bigint();
      const results = [];
      for (let i = 0; i < items.length; i += 1) {
        try {
          const v = await evaluate(items[i], cache);
          results.push({ index: i, ok: true, ...v });
        } catch (err) {
          if (!err.status) throw err; // programming error: surface it, never hide it
          results.push({
            index: i,
            ok: false,
            bondId: (items[i] && (items[i].bondId || (items[i].bond && items[i].bond.id))) || null,
            error: { type: err.name, message: err.message, issues: err.issues || undefined },
          });
        }
      }
      const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
      const ok = results.filter((r) => r.ok);
      if (persist && ok.length) {
        const ids = await repo.saveValuations(ok.map(toRecord));
        ok.forEach((r, k) => {
          r.id = ids[k];
        });
      }
      return {
        summary: {
          total: items.length,
          succeeded: ok.length,
          failed: items.length - ok.length,
          elapsedMs: Number(elapsedMs.toFixed(3)),
          throughputPerSec: Number(((items.length / elapsedMs) * 1000).toFixed(1)),
        },
        results,
      };
    },

    listValuations: (limit) => repo.listValuations(limit),
    getValuation: (id) => repo.getValuation(id),
  };
}

module.exports = { createValuationService, curveToJSON, curveFromJSON, MAX_BATCH };
