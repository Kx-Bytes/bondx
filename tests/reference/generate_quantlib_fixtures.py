#!/usr/bin/env python3
"""
Independent reference values from QuantLib (NFR-01).

Generates tests/fixtures/quantlib_reference.json: a seeded, randomised set of
bonds covering every supported day count, frequency, end-of-month maturities,
short front stubs, zero coupons and settlement on coupon / issue dates.

QuantLib is NOT a runtime dependency of BondX. This script is run once
(`make fixtures`) and its JSON output is committed; the Jest parity suite then
compares the JavaScript engine against it. The fixtures are a test oracle only;
no engine code reads them.

Pinned: QuantLib==1.36 (see tests/reference/requirements.txt).
"""
import json
import os
import random

import QuantLib as ql

SEED = 20261204
N_CASES = 120
OUT = os.path.join(os.path.dirname(__file__), "..", "fixtures", "quantlib_reference.json")

FREQ = {1: ql.Annual, 2: ql.Semiannual, 4: ql.Quarterly, 12: ql.Monthly}
DAY_COUNTS = ["ACT/ACT", "ACT/360", "ACT/365", "30/360"]


def ql_day_count(name):
    if name == "ACT/ACT":
        return ql.ActualActual(ql.ActualActual.ISMA)
    if name == "ACT/360":
        return ql.Actual360()
    if name == "ACT/365":
        return ql.Actual365Fixed()
    if name == "30/360":
        return ql.Thirty360(ql.Thirty360.BondBasis)
    raise ValueError(name)


def iso(d):
    return f"{d.year():04d}-{d.month():02d}-{d.dayOfMonth():02d}"


def make_case(rng, idx):
    freq = rng.choice([1, 2, 2, 2, 4, 12])
    dc_name = DAY_COUNTS[idx % len(DAY_COUNTS)]
    coupon = 0.0 if rng.random() < 0.08 else round(rng.uniform(0.0, 0.12), 4)
    term_years = rng.choice([1, 2, 3, 5, 7, 10, 15, 20, 30])
    issue = ql.Date(rng.randint(1, 28), rng.randint(1, 12), rng.randint(2000, 2022))

    style = rng.random()
    if style < 0.2:
        # End-of-month maturity
        m = ql.Date.endOfMonth(issue + ql.Period(term_years * 12, ql.Months))
    elif style < 0.45:
        # Odd maturity day => short front stub
        m = issue + ql.Period(term_years * 12, ql.Months) + ql.Period(rng.randint(5, 80), ql.Days)
    else:
        m = issue + ql.Period(term_years * 12, ql.Months)
    eom = ql.Date.isEndOfMonth(m)

    schedule = ql.Schedule(issue, m, ql.Period(12 // freq, ql.Months), ql.NullCalendar(),
                           ql.Unadjusted, ql.Unadjusted, ql.DateGeneration.Backward, eom)
    dates = list(schedule)

    span = m.serialNumber() - issue.serialNumber()
    pick = rng.random()
    if pick < 0.15:
        settle = issue
    elif pick < 0.3 and len(dates) > 2:
        settle = dates[rng.randint(1, len(dates) - 2)]  # exactly on a coupon date
    else:
        settle = ql.Date(issue.serialNumber() + rng.randint(1, span - 1))

    y = round(rng.uniform(-0.005, 0.15), 6)
    return freq, dc_name, coupon, issue, m, eom, settle, y, schedule


def main():
    rng = random.Random(SEED)
    cases = []
    for idx in range(N_CASES):
        freq, dc_name, coupon, issue, mat, eom, settle, y, schedule = make_case(rng, idx)
        ql.Settings.instance().evaluationDate = settle
        dc = ql_day_count(dc_name)
        bond = ql.FixedRateBond(0, 100.0, schedule, [coupon], dc, ql.Unadjusted, 100.0, issue)

        f = FREQ[freq]
        clean = bond.cleanPrice(y, dc, ql.Compounded, f, settle)
        dirty = bond.dirtyPrice(y, dc, ql.Compounded, f, settle)
        accrued = bond.accruedAmount(settle)
        rate = ql.InterestRate(y, dc, ql.Compounded, f)
        mac = ql.BondFunctions.duration(bond, rate, ql.Duration.Macaulay, settle)
        mod = ql.BondFunctions.duration(bond, rate, ql.Duration.Modified, settle)
        conv = ql.BondFunctions.convexity(bond, rate, settle)

        # Inverse problem: yield implied by a perturbed clean price
        target_clean = round(clean * (1 + rng.uniform(-0.03, 0.03)), 6)
        implied = bond.bondYield(ql.BondPrice(target_clean, ql.BondPrice.Clean), dc, ql.Compounded, f,
                                 settle, 1.0e-14, 500)

        cases.append({
            "id": f"QL-{idx:03d}",
            "bond": {
                "faceValue": "100",
                "couponRate": f"{coupon:.4f}",
                "issueDate": iso(issue),
                "maturityDate": iso(mat),
                "frequency": freq,
                "dayCount": dc_name,
                "endOfMonth": bool(eom),
            },
            "valuationDate": iso(settle),
            "yield": f"{y:.6f}",
            "expected": {
                "cleanPrice": clean,
                "dirtyPrice": dirty,
                "accruedInterest": accrued,
                "macaulayDuration": mac,
                "modifiedDuration": mod,
                "convexity": conv,
                "couponCount": len(list(bond.cashflows())) - 1,
            },
            "inverse": {"cleanPrice": f"{target_clean:.6f}", "expectedYield": implied},
        })

    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with open(OUT, "w") as fh:
        json.dump({"generator": "QuantLib " + ql.__version__, "seed": SEED, "cases": cases}, fh, indent=1)
    print(f"wrote {len(cases)} cases to {os.path.normpath(OUT)}")


if __name__ == "__main__":
    main()
