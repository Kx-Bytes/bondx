**Submission Header:** Problem 1 – BondX: Deterministic Bond Pricing & Analytics Engine
Problem 1 – BondX: Deterministic Bond Pricing & Analytics Engine

Candidate Name: Kiran Biju

Institution & Roll Identifier: VIT Chennai, 23BCE1313

GitHub Repository Link: https://github.com/Kx-Bytes/bondx

Target Commit Hash: dbcdf52654c59514d7cc1581e01ab44fa420fc3d


## 1. Problem Definition
Value a fixed-rate bond from its terms and market rates: generate contractual cash flows, apply day-count conventions, discount to a valuation date, and report clean/dirty price, YTM, duration, convexity and rate scenarios, reproducibly.

## 2. Solution Approach with Use Case
1. Enter terms, or pick a saved bond: face, coupon, dates, frequency, day count.
2. Choose a pricing input: a **yield**, an observed **clean price** (solves YTM), or the **Treasury curve + credit spread**.
3. BondX returns price, accrued, YTM, risk, cash flows with discount factors, scenarios, and an audit record.
4. Batch: up to 10,000 records; bad rows are reported individually, never stopping the batch.

**Trade-offs:** Yield pricing is primary (exact, industry-standard). The curve treats par yields as zero rates, a disclosed approximation; bootstrapping is the upgrade path. OSBAP prices are comparison data only.

## 3. User Interface Design
A single-page React dashboard: **Price** (form, KPIs, scenario chart comparing full reprice with the duration+convexity estimate, cash flows, audit), **Batch**, **Market data** (CSV upload, curve chart) and **Audit trail**.

## 4. System Architecture & Technical Approach
A modular monolith: React → Express → validation → schedule/day-count → cash flows → pricing → YTM/risk → PostgreSQL. `src/core` is pure: no I/O, clock or randomness.

**Formulation:** DF_i = (1+y/f)^−(f·t_i), with t_i the stepwise day-count time, so f·t_i = w + k under ACT/ACT ICMA. Macaulay = Σt·CF·DF/P; Modified = Mac/(1+y/f); Convexity = ΣCF·DF·t(ft+1)/(f(1+y/f)²)/P. Schedules roll backward from maturity (EOM rule, short front stub on an ICMA notional period).

**Choices:**
- decimal.js at 34 digits, rounded once at output, serialised as strings.
- Integer day serials: time-zone-free dates.
- Day counts in a lookup table: a new convention is one entry.
- YTM by **safeguarded Newton–Raphson** (bisection fallback, guaranteed bracket), run in doubles and then re-priced in decimal with the residual reported.

## 5. Invariants, Concurrency & Edge Conditions
**Guaranteed and property-tested** (fast-check, thousands of random bonds):
- clean + accrued = dirty;
- price strictly decreasing in yield; convexity > 0;
- Macaulay ≤ time to maturity (equal for zero coupons);
- YTM round trip |Δy| < 1e-9; ΣPV = dirty;
- par at coupon = yield on coupon dates;
- face-scaling invariance; byte-identical output for identical input.

**Parity:** 120 seeded QuantLib 1.36 cases (all conventions, stubs, EOM, zero coupons), maximum error 5×10⁻¹¹ per 100.

**Edge and adversarial cases:** settlement on issue, coupon and maturity−1 dates; 1,200-flow bonds; yields from −49% to 200%; unsolvable prices (rejected, never mis-priced); missing curves (HTTP 422); malformed CSV; injection payloads.

**Concurrency:** the engine is stateless, so requests share nothing.

## 6. Empirical Benchmarks & Performance Metrics
Environment: 2-vCPU Intel Xeon, 7.8 GB RAM, Node 22.23.5, single thread, in-memory store. Data: seeded synthetic bonds, terms of 2–30 years, every convention.

Single bond, full analytics + 6 scenarios (p50 / p95 / p99):
- yield: 2.96 / 12.4 / 20.5 ms
- price (solve YTM): 3.20 / 13.7 / 22.0 ms
- curve: 2.06 / 15.3 / 34.3 ms

Batches: 1,000 bonds in 1.52 s (660/s) or 4.23 s with scenarios; 10,000 at 594/s. NFR-03 (<100 ms) and NFR-04 pass.

## 7. Trade-Off Analysis & Scalability Limits
**Precision vs. speed (the main one):** fractional decimal powers cost about 100 µs each.
- *Yield mode:* memoising the step factor between consecutive cash flows cut per-bond cost by more than 10×, with QuantLib parity unchanged.
- *Curve mode:* each discount factor uses a different interpolated rate, so memoising can't help. Here only the power runs in IEEE doubles, still 12 orders of magnitude finer than the 2-dp market input; cash flows and aggregation stay decimal.

**Other trade-offs:** no holiday calendars, T+0 settlement, front stubs only; all documented.

**At 10× scale:**
- *Bottleneck:* single-threaded CPU-bound pricing, plus row-by-row audit inserts.
- *Remediation:* worker_threads sharded by bond, `COPY` bulk inserts, stateless replicas behind a load balancer.

## 8. AI Assistance Audit Log
**Tools:** Claude (Anthropic, Claude Opus 5.5) for scaffolding, tests and documentation; outputs verified against QuantLib.

**Flaws found and fixed:**
1. **Wrong test assumption.** AI-written tests asserted that a clean price of 999 implies an "impossible yield". Diagnosis: on a 10-year bond it is reachable at about −30%; the solver was right. Fix: test a bond 45 days from maturity, where the bound is provable.
2. **Performance defect.** The first curve engine computed every discount factor with a 34-digit decimal power, and p99 hit 237 ms, failing NFR-03. The benchmark caught it; the fix is described in §7.
3. **Flawed generator.** The dashboard's synthetic generator produced matured bonds (25% rejected); fixed by constraining maturities.
