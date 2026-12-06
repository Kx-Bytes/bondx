'use strict';
/**
 * Calendar-date arithmetic without time zones.
 *
 * A date is represented as an integer "serial": days since 1970-01-01 (UTC).
 * Using plain integers keeps ACT day counts exact and makes dates trivially
 * comparable, hashable and deterministic regardless of the host time zone.
 */
const MS_PER_DAY = 86400000;
const ISO_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function isLeapYear(y) {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
}

function daysInMonth(y, m) {
  return [31, isLeapYear(y) ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m - 1];
}

function toSerial(y, m, d) {
  return Math.round(Date.UTC(y, m - 1, d) / MS_PER_DAY);
}

function fromSerial(serial) {
  const dt = new Date(serial * MS_PER_DAY);
  return { y: dt.getUTCFullYear(), m: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
}

/** Strictly parse "YYYY-MM-DD". Returns a serial or null when invalid. */
function parseISO(text) {
  if (typeof text !== 'string') return null;
  const m = ISO_RE.exec(text.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  if (y < 1900 || y > 2200 || mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo)) return null;
  return toSerial(y, mo, d);
}

function toISO(serial) {
  const { y, m, d } = fromSerial(serial);
  return `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function isEndOfMonth(serial) {
  const { y, m, d } = fromSerial(serial);
  return d === daysInMonth(y, m);
}

/**
 * Move a date by a whole number of months (negative = backwards).
 * The day is clamped to the target month's length; with `endOfMonth` the
 * result is pinned to the last day of the target month.
 */
function addMonths(serial, months, endOfMonth = false) {
  const { y, m, d } = fromSerial(serial);
  const total = y * 12 + (m - 1) + months;
  const ny = Math.floor(total / 12);
  const nm = (total % 12) + 1;
  const last = daysInMonth(ny, nm);
  return toSerial(ny, nm, endOfMonth ? last : Math.min(d, last));
}

module.exports = {
  isLeapYear,
  daysInMonth,
  toSerial,
  fromSerial,
  parseISO,
  toISO,
  isEndOfMonth,
  addMonths,
};
