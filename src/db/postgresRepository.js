'use strict';
/**
 * PostgreSQL repository (bonds, market data, valuation audit trail).
 * Raw parameterised SQL through `pg` — no ORM, every query is visible here.
 */
const fs = require('fs');
const path = require('path');

const SCHEMA = fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8');

function isoDate(v) {
  if (v instanceof Date) {
    return `${v.getFullYear()}-${String(v.getMonth() + 1).padStart(2, '0')}-${String(v.getDate()).padStart(2, '0')}`;
  }
  return String(v).slice(0, 10);
}

/**
 * @param {import('pg').Pool} pool  any object exposing query(text, params) and end()
 */
function createPostgresRepository(pool) {
  async function rowsToCurve(rows) {
    if (!rows.length) return null;
    return {
      curveDate: isoDate(rows[0].curve_date),
      source: rows[0].source,
      points: rows.map((r) => ({ tenorYears: String(r.tenor_years), rate: String(r.rate) })),
    };
  }

  return {
    kind: 'postgres',

    async init() {
      for (const stmt of SCHEMA.split(';').map((s) => s.trim()).filter(Boolean)) {
        await pool.query(stmt);
      }
    },
    async close() {
      await pool.end();
    },

    async saveBond(terms) {
      await pool.query(
        `INSERT INTO bonds (id, name, terms) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET name = EXCLUDED.name, terms = EXCLUDED.terms, updated_at = now()`,
        [terms.id, terms.name || null, JSON.stringify(terms)],
      );
      return terms;
    },
    async getBond(id) {
      const { rows } = await pool.query('SELECT terms FROM bonds WHERE id = $1', [id]);
      return rows.length ? rows[0].terms : null;
    },
    async listBonds() {
      const { rows } = await pool.query('SELECT terms FROM bonds ORDER BY id');
      return rows.map((r) => r.terms);
    },

    async saveCurve(curve) {
      await pool.query('DELETE FROM market_rates WHERE curve_date = $1 AND source = $2', [curve.curveDate, curve.source]);
      for (const p of curve.points) {
        await pool.query(
          'INSERT INTO market_rates (curve_date, source, tenor_years, rate) VALUES ($1, $2, $3, $4)',
          [curve.curveDate, curve.source, p.tenorYears, p.rate],
        );
      }
    },
    async findCurve({ curveDate, onOrBefore }) {
      const pick = curveDate
        ? await pool.query(
            'SELECT curve_date, source FROM market_rates WHERE curve_date = $1 ORDER BY source LIMIT 1',
            [curveDate],
          )
        : await pool.query(
            'SELECT curve_date, source FROM market_rates WHERE curve_date <= $1 ORDER BY curve_date DESC, source LIMIT 1',
            [onOrBefore],
          );
      if (!pick.rows.length) return null;
      const { rows } = await pool.query(
        `SELECT curve_date, source, tenor_years, rate FROM market_rates
         WHERE curve_date = $1 AND source = $2 ORDER BY tenor_years`,
        [isoDate(pick.rows[0].curve_date), pick.rows[0].source],
      );
      return rowsToCurve(rows);
    },
    async listCurves() {
      const { rows } = await pool.query(
        `SELECT curve_date, source, COUNT(*)::int AS tenors FROM market_rates
         GROUP BY curve_date, source ORDER BY curve_date DESC`,
      );
      return rows.map((r) => ({ curveDate: isoDate(r.curve_date), source: r.source, tenors: Number(r.tenors) }));
    },

    async saveValuations(records) {
      const ids = [];
      for (const r of records) {
        const { rows } = await pool.query(
          `INSERT INTO valuations (bond_id, valuation_date, pricing_mode, input_hash, result_hash,
             engine_version, git_commit, market_source, market_date, request, result)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id`,
          [
            r.bondId || null,
            r.valuationDate,
            r.pricingMode,
            r.inputHash,
            r.resultHash,
            r.engineVersion,
            r.gitCommit,
            r.marketSource || null,
            r.marketDate || null,
            JSON.stringify(r.request),
            JSON.stringify(r.result),
          ],
        );
        ids.push(Number(rows[0].id));
      }
      return ids;
    },
    async listValuations(limit = 50) {
      const { rows } = await pool.query(
        `SELECT id, bond_id, valuation_date, pricing_mode, input_hash, result_hash, engine_version,
                git_commit, market_source, market_date, created_at
         FROM valuations ORDER BY id DESC LIMIT $1`,
        [limit],
      );
      return rows.map((r) => ({
        id: Number(r.id),
        bondId: r.bond_id,
        valuationDate: isoDate(r.valuation_date),
        pricingMode: r.pricing_mode,
        inputHash: r.input_hash,
        resultHash: r.result_hash,
        engineVersion: r.engine_version,
        gitCommit: r.git_commit,
        marketSource: r.market_source,
        marketDate: r.market_date ? isoDate(r.market_date) : null,
        createdAt: new Date(r.created_at).toISOString(),
      }));
    },
    async getValuation(id) {
      const { rows } = await pool.query('SELECT id, request, result, created_at FROM valuations WHERE id = $1', [Number(id)]);
      if (!rows.length) return null;
      return { id: Number(rows[0].id), request: rows[0].request, result: rows[0].result, createdAt: rows[0].created_at };
    },
  };
}

module.exports = { createPostgresRepository, isoDate };
