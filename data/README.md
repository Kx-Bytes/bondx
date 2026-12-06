# Data

| File | What it is | Provenance |
|---|---|---|
| `treasury_par_yield_curve_sample.csv` | Four Treasury par-yield curves in the **official Treasury "Daily Par Yield Curve Rates" CSV layout** | **Illustrative values** rounded for demonstration. They are close to the published curves, but they are not an official extract. Replace with a real download (see below). |
| `sample_bonds.json` | The evaluation set used by `make run`: every pricing mode, day count and frequency, a front stub, an end-of-month bond, a zero coupon, and three records that must be rejected | Hand-written terms |
| `observed_prices_synthetic.csv` | Five observed-price rows for `npm run compare` | **Synthetic.** It shows the OSBAP comparison workflow; the rows are not real market observations |

## Using real data

**Treasury curves (FR-02).** Download the CSV from home.treasury.gov
(Interest Rate Data → Daily Treasury Par Yield Curve Rates → CSV). Then load it with either:

```bash
npm run import:treasury -- path/to/daily-treasury-rates.csv           # into PostgreSQL / configured store
curl -X POST --data-binary @daily-treasury-rates.csv -H 'Content-Type: text/csv' \
     http://localhost:8080/api/market-data/treasury                   # via the API
```

The importer accepts `MM/DD/YYYY` or ISO dates. It skips blank or `N/A` tenors and reports each
rejected row. Every valuation records the curve date, the source label and a SHA-256 checksum of
the curve points (NFR-09).

**OSBAP (openbondassetpricing.com/data).** Check the data dictionary and the licence before you
use or redistribute an extract. Map its columns to the header used by
`observed_prices_synthetic.csv`: id, date, issue, maturity, coupon, frequency, day count and
clean price. Then run `npm run compare -- your_extract.csv --curve real_treasury.csv`.

Observed prices are comparison data, not fair values. The implied spread over Treasuries absorbs
credit, liquidity, transaction effects and the error from treating par yields as zero rates.
