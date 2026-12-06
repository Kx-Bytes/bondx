'use strict';
/**
 * Coupon schedule generation (FR-03).
 *
 * Rules (documented conventions, mirrored in the QuantLib reference script):
 *  - Dates roll BACKWARD from maturity in steps of 12/frequency months.
 *  - Dates are unadjusted (no holiday calendar / business-day roll).
 *  - End-of-month rule: if `endOfMonth` is true (default: true when maturity is
 *    the last day of its month) every generated date is pinned to month end.
 *  - If the backward roll does not land exactly on the issue date, the first
 *    period is a SHORT FRONT STUB [issueDate, firstCouponDate]. Its notional
 *    reference period is [firstCouponDate - tenor, firstCouponDate], which is
 *    what ACT/ACT (ICMA) uses to pro-rate the stub coupon and accrual.
 *  - Long or back stubs cannot arise from this rule and are therefore never
 *    produced; schedules needing them are out of scope.
 */
const { addMonths, isEndOfMonth } = require('./dates');

function resolveEndOfMonth(bond) {
  return bond.endOfMonth === undefined ? isEndOfMonth(bond.maturityDate) : bond.endOfMonth;
}

/**
 * @returns {{ periods: Array<{accrualStart:number, accrualEnd:number, refStart:number, refEnd:number, isStub:boolean}>, endOfMonth: boolean, tenorMonths: number }}
 */
function generateSchedule(bond) {
  const tenorMonths = 12 / bond.frequency;
  const eom = resolveEndOfMonth(bond);
  const eomFor = (d) => eom && isEndOfMonth(d);

  // Each date is computed from maturity directly (not iteratively) so that
  // month-length clamping never drifts (e.g. 31st -> 30th -> 28th -> 28th).
  const couponDates = [bond.maturityDate];
  let landsOnIssue = false;
  for (let i = 1; ; i += 1) {
    const d = addMonths(bond.maturityDate, -i * tenorMonths, eomFor(bond.maturityDate));
    if (d === bond.issueDate) {
      landsOnIssue = true;
      break;
    }
    if (d < bond.issueDate) break;
    couponDates.push(d);
  }
  couponDates.reverse();

  const periods = [];
  let start = bond.issueDate;
  couponDates.forEach((end, idx) => {
    const isStub = idx === 0 && !landsOnIssue;
    const refStart = isStub ? addMonths(end, -tenorMonths, eomFor(end)) : start;
    periods.push({ accrualStart: start, accrualEnd: end, refStart, refEnd: end, isStub });
    start = end;
  });

  return { periods, endOfMonth: eom, tenorMonths };
}

module.exports = { generateSchedule, resolveEndOfMonth };
