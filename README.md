# BondX: Deterministic Bond Pricing & Analytics Engine

Yubi Engineering Campus Challenge, Problem Statement 1.

BondX takes a bond's terms and market rates and does four things:
- generates the contractual cash flows;
- discounts them to a valuation date;
- shows how each number was derived;
- measures how sensitive the price is to rate moves.

Every result is reproducible and carries an audit record.

## One-command run

```bash
make run          # = docker compose up --build
```

This builds the image and starts PostgreSQL. It then **prices the sample evaluation set end to end**: it imports the Treasury curves, registers the bonds, batch-prices them, writes the audit records, and checks the expected rejections. The summary table appears in the logs, and the container exits non-zero on any regression. Finally it serves the dashboard and API at **http://localhost:8080**. A cold build takes well under 3 minutes.

| Command | What it does |
|---|---|
| `make run-lite` | Single container with the in-memory store, no PostgreSQL |
| `make test` | Full automated suite inside the pinned container toolchain |
| `make local` | No Docker (Node ≥ 20.18): build the dashboard, price the sample set, serve on :8080 |
| `npm test` | Test suite on the host |
| `npm run bench` | Benchmarks; writes `benchmarks/results.json` |

Out-of-sample data:

```bash
npm run price -- my_bonds.json --curve daily-treasury-rates.csv --out results.json
```

`my_bonds.json` uses the same schema as the batch API (see below). `daily-treasury-rates.csv` is the
official Treasury download. For more on data sources, see [data/README.md](data/README.md).

## Architecture

A modular monolith with no microservices:

```
React dashboard ─► Express API ─► Validation ─► Schedule & day-count ─► Cash flows
   (frontend/)      (src/api)     (src/core)                              │
                                                                          ▼
     PostgreSQL ◄── Audit (hashes, provenance) ◄── YTM & risk ◄── Discounting / pricing
     (src/db)          (src/audit)                 (src/core)       (src/core)
```

| Path | Responsibility |
|---|---|
| `src/core/dates.js` | Calendar arithmetic on integer day serials (time-zone free) |
| `src/core/daycount.js` | ACT/ACT (ICMA), ACT/360, ACT/365F, 30/360 Bond Basis (FR-04) |
| `src/core/schedule.js` | Backward schedule from maturity, end-of-month rule, short front stub (FR-03) |
| `src/core/cashflows.js` | Coupon amounts, principal, accrued interest (FR-03, FR-06) |
| `src/core/pricing.js` | Discount plan, dirty/clean price, Macaulay/modified duration, convexity, DV01 (FR-05, FR-08) |
| `src/core/ytm.js` | Safeguarded Newton–Raphson YTM solver (FR-07) |
| `src/core/curve.js` | Treasury curve interpolation, spread pricing, effective risk, implied spread |
| `src/core/engine.js` | Pure orchestrator: inputs → full valuation and scenarios (FR-09) |
| `src/core/validation.js` | Input validation with field-level issues (FR-01, NFR-05) |
| `src/core/format.js` | The single rounding point (NFR-10) |
| `src/market/treasury.js` | Treasury par-yield CSV importer (FR-02) |
| `src/services/` | Validation → market data → engine → audit → persistence; batch isolation (FR-11) |
| `src/audit/` | Canonical hashing, engine version and git commit, conventions (NFR-02, NFR-09) |
| `src/db/` | PostgreSQL repository (raw SQL) and an in-memory repository with the same interface |
| `src/api/` | REST endpoints and error mapping |
| `src/cli/` | Sample run, file pricing, Treasury import, observed-price comparison |
| `frontend/` | React dashboard (Vite), built into `public/` and served by Express (FR-10) |
| `tests/` | Unit, invariant (property-based), QuantLib parity, integration, PostgreSQL, stress |
| `benchmarks/` | Latency and throughput harness, plus recorded results |

## Conventions (documented, enforced and tested)

- **Schedule:** rolled backward from maturity in steps of 12/f months. Dates are unadjusted, with no holiday calendar. If the maturity falls on a month end, every coupon date does too (end-of-month rule). If the issue date is off-cycle, the first period is a short front stub, accrued over a notional reference period.
- **Coupons:** each coupon is face × rate × year fraction. Under ACT/ACT a regular coupon is therefore exactly face × rate / f.
- **Settlement:** T+0, so settlement equals the valuation date. A cash flow paid on the settlement date is excluded.
- **Yield compounding:** periodic at the coupon frequency, so DF = (1 + y/f)^−(f·t). Here t is the stepwise day-count time from settlement to each cash flow. This matches QuantLib `Compounded`.
- **Curve mode:** Treasury par yields, linearly interpolated with flat extrapolation, plus a parallel spread. Discounting is semi-annual on ACT/365F time.
- **Quoting:** prices per 100 face, with clean = dirty − accrued. The `*Value` fields are currency amounts on the face value.
- **Arithmetic:** decimal.js at 34 significant digits, rounded half-even once, at output. Prices, yields and risk go out at 10 dp; discount factors at 12 dp. All are serialised as strings.

## API

| Method & path | Purpose |
|---|---|
| `GET /api/health`, `GET /api/meta` | Status, engine version and storage; supported conventions |
| `POST /api/bonds` · `GET /api/bonds` · `GET /api/bonds/:id` | Create, upsert, list and view bond terms |
| `POST /api/market-data/treasury` | Import a Treasury CSV (raw `text/csv` or `{csv, source}`) |
| `GET /api/market-data/curves[/:date]` | Stored curves |
| `POST /api/valuations[?persist=false]` | Price one bond (persisted to the audit trail by default) |
| `POST /api/valuations/batch[?persist=true]` | Price up to 10,000 records; invalid records are reported per row |
| `GET /api/valuations[/:id]` | Audit trail |

```bash
curl -s localhost:8080/api/valuations -H 'Content-Type: application/json' -d '{
  "bond": {"faceValue":"1000","couponRate":"0.05","issueDate":"2020-01-15",
           "maturityDate":"2030-01-15","frequency":2,"dayCount":"ACT/ACT"},
  "valuationDate": "2024-03-10",
  "pricing": {"mode":"price","cleanPrice":"95.12"},
  "scenariosBps": [-100,-50,50,100]
}'
```

There are three pricing modes:
- `{"mode":"yield","yield":"0.06"}`
- `{"mode":"price","cleanPrice":"97.5"}`, which solves for YTM
- `{"mode":"curve","spreadBps":"120","curveDate":"2024-12-13"}`, where `curveDate` is optional; without it, the latest curve on or before the valuation date is used

Errors return `400` (validation, with one `issues[]` entry per field), `422` (missing market data or an unsolvable price) or `404`.

## Tests

`npm test` runs 346 tests:

| Suite | What it proves |
|---|---|
| `tests/unit` | Day counts against hand-computed values, schedules, stubs, end-of-month, accrual, validation, the solver, the curve, CSV import |
| `tests/invariants` | Property-based (fast-check) checks on thousands of random bonds. Clean + accrued = dirty. Price strictly falls as yield rises. Convexity > 0. Macaulay duration ≤ maturity, and equals it for zero coupons. The YTM round trip holds. Present values sum to the dirty value. Face scaling, determinism, par at coupon = yield |
| `tests/parity` | 120 seeded QuantLib 1.36 cases covering clean and dirty price, accrued, durations, convexity and the inverse YTM. Observed maximum error is 5×10⁻¹¹ per 100 |
| `tests/integration` | The full HTTP stack, and the PostgreSQL repository against pg-mem (and a real server when `TEST_DATABASE_URL` is set) |
| `tests/stress` | 1,000 unseen synthetic bonds; 100-year monthly bonds; extreme yields and prices; hostile payloads |

Coverage (`npm run test:coverage`, excluding CLI entry points): 95% statements, 89% branches, 97% lines.

To regenerate the QuantLib fixtures, run `make fixtures`. That step needs Python and `QuantLib==1.36`; QuantLib is never a runtime dependency.

## Reproducibility

- **Dependencies:** pinned with exact versions in `package.json` and committed `package-lock.json` files (root and `frontend/`), installed with `npm ci`.
- **Images:** pinned tags `node:20.18.1-alpine3.20` and `postgres:16.6-alpine3.20`.
- **Determinism:** the engine is pure, with no clock, randomness or I/O. Synthetic data generators are seeded. Every result carries an `inputHash` and a `resultHash`, so identical inputs give identical hashes.
# yubi-challenge-bondx
