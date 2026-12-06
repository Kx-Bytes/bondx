'use strict';
/**
 * U.S. Treasury Daily Par Yield Curve CSV importer (FR-02).
 *
 * Accepts the layout published by home.treasury.gov ("Daily Treasury Par Yield
 * Curve Rates" CSV download):
 *   Date,1 Mo,1.5 Month,2 Mo,3 Mo,4 Mo,6 Mo,1 Yr,2 Yr,3 Yr,5 Yr,7 Yr,10 Yr,20 Yr,30 Yr
 * Dates may be MM/DD/YYYY or YYYY-MM-DD. Rates are in percent. Blank / "N/A"
 * cells (e.g. tenors that did not exist on that date) are skipped. Rows that
 * cannot form a curve are reported, never silently dropped.
 */
const { D } = require('../core/decimal');
const { parseISO, toISO } = require('../core/dates');
const { MarketDataError } = require('../core/errors');

const TENOR_RE = /^(\d+(?:\.\d+)?)\s*(mo|mos|month|months|yr|yrs|year|years)$/i;

function tenorYears(header) {
  const m = TENOR_RE.exec(header.trim());
  if (!m) return null;
  const n = new D(m[1]);
  return /^m/i.test(m[2]) ? n.div(12) : n;
}

function parseDateCell(text) {
  const t = text.trim().replace(/^"|"$/g, '');
  const us = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(t);
  if (us) return parseISO(`${us[3]}-${us[1].padStart(2, '0')}-${us[2].padStart(2, '0')}`);
  return parseISO(t);
}

function splitCsvLine(line) {
  return line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
}

/**
 * @returns {{ curves: Array<{curveDate:number, source:string, points:Array}>, rejected: Array<{line:number, reason:string}> }}
 */
function parseTreasuryCsv(text, source = 'U.S. Treasury Daily Par Yield Curve') {
  if (typeof text !== 'string' || !text.trim()) throw new MarketDataError('Treasury CSV is empty');
  const lines = text.replace(/^﻿/, '').split(/\r?\n/).filter((l) => l.trim());
  const header = splitCsvLine(lines[0]);
  if (!/^date$/i.test(header[0])) throw new MarketDataError('Treasury CSV must start with a "Date" column');
  const tenors = header.slice(1).map(tenorYears);
  if (tenors.filter(Boolean).length < 2) throw new MarketDataError('Treasury CSV has fewer than two recognisable tenor columns');

  const curves = [];
  const rejected = [];
  const seen = new Set();
  for (let i = 1; i < lines.length; i += 1) {
    const cells = splitCsvLine(lines[i]);
    const curveDate = parseDateCell(cells[0] || '');
    if (curveDate === null) {
      rejected.push({ line: i + 1, reason: `invalid date "${cells[0]}"` });
      continue;
    }
    if (seen.has(curveDate)) {
      rejected.push({ line: i + 1, reason: `duplicate date ${toISO(curveDate)}` });
      continue;
    }
    const points = [];
    tenors.forEach((t, j) => {
      const raw = cells[j + 1];
      if (!t || raw === undefined || raw === '' || /^n\/?a$/i.test(raw)) return;
      if (!/^-?\d+(\.\d+)?$/.test(raw)) return;
      const pct = new D(raw);
      if (pct.abs().gt(50)) return; // implausible: ignore cell rather than poison the curve
      points.push({ tenorYears: t, rate: pct.div(100) });
    });
    if (points.length < 2) {
      rejected.push({ line: i + 1, reason: 'fewer than two valid rates' });
      continue;
    }
    seen.add(curveDate);
    curves.push({ curveDate, source, points });
  }
  return { curves, rejected };
}

module.exports = { parseTreasuryCsv, tenorYears };
