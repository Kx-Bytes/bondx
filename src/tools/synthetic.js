'use strict';
/**
 * Seeded synthetic bond generator (benchmarks and stress tests). Deterministic:
 * the same seed always yields the same portfolio, so benchmark inputs are
 * reproducible (NFR-02, NFR-04).
 */
const { toISO, toSerial } = require('../core/dates');

/** mulberry32: tiny, fast, well-distributed 32-bit PRNG. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DAY_COUNTS = ['ACT/ACT', 'ACT/360', 'ACT/365', '30/360'];
const FREQS = [1, 2, 2, 2, 4, 12];
const TERMS = [2, 3, 5, 7, 10, 20, 30];

/**
 * @param {number} n
 * @param {object} opts { seed, modes: ['yield','price','curve'], valuationDate: 'YYYY-MM-DD', scenariosBps }
 */
function generateRequests(n, { seed = 42, modes = ['yield', 'price', 'curve'], valuationDate = '2024-12-13', scenariosBps } = {}) {
  const r = rng(seed);
  const pick = (arr) => arr[Math.floor(r() * arr.length)];
  const [vy, vm, vd] = valuationDate.split('-').map(Number);
  const valSerial = toSerial(vy, vm, vd);
  const out = [];
  for (let i = 0; i < n; i += 1) {
    const term = pick(TERMS);
    const issue = valSerial - 30 - Math.floor(r() * 365 * Math.min(term - 1, 8));
    const maturityApprox = issue + Math.round(term * 365.25) + Math.floor(r() * 40);
    const mode = modes[i % modes.length];
    const coupon = (Math.round(r() * 900) / 10000).toFixed(4); // 0%–9%
    const req = {
      bond: {
        id: `SYN-${seed}-${i}`,
        faceValue: '1000',
        couponRate: coupon,
        issueDate: toISO(issue),
        maturityDate: toISO(Math.max(maturityApprox, valSerial + 40)),
        frequency: pick(FREQS),
        dayCount: pick(DAY_COUNTS),
      },
      valuationDate,
    };
    if (mode === 'yield') req.pricing = { mode, yield: (0.005 + r() * 0.1).toFixed(6) };
    if (mode === 'price') req.pricing = { mode, cleanPrice: (80 + r() * 35).toFixed(4) };
    if (mode === 'curve') req.pricing = { mode, spreadBps: String(Math.round(r() * 400)) };
    if (scenariosBps) req.scenariosBps = scenariosBps;
    out.push(req);
  }
  return out;
}

module.exports = { rng, generateRequests };
