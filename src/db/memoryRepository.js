'use strict';
/**
 * In-memory repository. Same interface as the PostgreSQL repository; used by
 * tests, by the CLI, and as the fallback when DATABASE_URL is not configured,
 * so the engine is always runnable with zero infrastructure.
 */
function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

function createMemoryRepository() {
  const bonds = new Map();
  const curves = new Map(); // key: `${curveDate}|${source}`
  const valuations = [];
  let seq = 0;

  return {
    kind: 'memory',
    async init() {},
    async close() {},

    async saveBond(terms) {
      bonds.set(terms.id, clone(terms));
      return clone(terms);
    },
    async getBond(id) {
      return bonds.has(id) ? clone(bonds.get(id)) : null;
    },
    async listBonds() {
      return [...bonds.values()].map(clone).sort((a, b) => a.id.localeCompare(b.id));
    },

    async saveCurve(curve) {
      curves.set(`${curve.curveDate}|${curve.source}`, clone(curve));
    },
    /** Exact date when given; otherwise the latest curve on or before `onOrBefore`. */
    async findCurve({ curveDate, onOrBefore }) {
      const all = [...curves.values()].sort((a, b) => b.curveDate.localeCompare(a.curveDate));
      const hit = curveDate
        ? all.find((c) => c.curveDate === curveDate)
        : all.find((c) => c.curveDate <= onOrBefore);
      return hit ? clone(hit) : null;
    },
    async listCurves() {
      return [...curves.values()]
        .map((c) => ({ curveDate: c.curveDate, source: c.source, tenors: c.points.length }))
        .sort((a, b) => b.curveDate.localeCompare(a.curveDate));
    },

    async saveValuations(records) {
      return records.map((r) => {
        seq += 1;
        valuations.push({ id: seq, createdAt: new Date().toISOString(), ...clone(r) });
        return seq;
      });
    },
    async listValuations(limit = 50) {
      return valuations
        .slice(-limit)
        .reverse()
        .map(({ request, result, ...summary }) => clone(summary));
    },
    async getValuation(id) {
      const v = valuations.find((x) => x.id === Number(id));
      return v ? clone(v) : null;
    },
  };
}

module.exports = { createMemoryRepository };
