import React, { useEffect, useState } from 'react';
import { api, fmt, pct } from './api.js';
import LineChart from './LineChart.jsx';

const PRESETS = {
  'UST 5Y 4.25% semi (ACT/ACT)': { faceValue: '1000', couponRate: '0.0425', issueDate: '2023-11-30', maturityDate: '2028-11-30', frequency: 2, dayCount: 'ACT/ACT' },
  'Corporate 10Y 5.5% (30/360)': { faceValue: '1000', couponRate: '0.055', issueDate: '2021-03-15', maturityDate: '2031-03-15', frequency: 2, dayCount: '30/360' },
  'Front stub 4.75% (ACT/ACT)': { faceValue: '1000', couponRate: '0.0475', issueDate: '2024-02-02', maturityDate: '2034-04-15', frequency: 2, dayCount: 'ACT/ACT' },
  'Quarterly 6% (ACT/360)': { faceValue: '1000', couponRate: '0.06', issueDate: '2023-01-10', maturityDate: '2026-01-10', frequency: 4, dayCount: 'ACT/360' },
  '10Y zero coupon': { faceValue: '1000', couponRate: '0', issueDate: '2020-01-15', maturityDate: '2030-01-15', frequency: 2, dayCount: 'ACT/ACT' },
  '30Y 4.75% long bond': { faceValue: '1000', couponRate: '0.0475', issueDate: '2023-11-15', maturityDate: '2053-11-15', frequency: 2, dayCount: 'ACT/ACT' },
};
const FIRST = Object.keys(PRESETS)[0];

function Field({ label, children, hint }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}

function Kpi({ label, value, sub }) {
  return (
    <div className="kpi">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

export default function PricePanel({ meta, onPriced }) {
  const [bond, setBond] = useState({ ...PRESETS[FIRST] });
  const [valuationDate, setValuationDate] = useState('2024-12-13');
  const [mode, setMode] = useState('yield');
  const [yieldPct, setYieldPct] = useState('4.50');
  const [cleanPrice, setCleanPrice] = useState('98.50');
  const [spreadBps, setSpreadBps] = useState('120');
  const [scenarios, setScenarios] = useState('-100, -50, -25, 25, 50, 100');
  const [saved, setSaved] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [out, setOut] = useState(null);
  const [notice, setNotice] = useState(null);

  useEffect(() => {
    api.listBonds().then(setSaved).catch(() => {});
  }, []);

  const set = (k) => (e) => setBond((b) => ({ ...b, [k]: k === 'frequency' ? Number(e.target.value) : e.target.value }));

  function buildRequest() {
    const pricing =
      mode === 'yield'
        ? { mode, yield: (Number(yieldPct) / 100).toString() }
        : mode === 'price'
          ? { mode, cleanPrice }
          : { mode, spreadBps };
    const scenariosBps = scenarios
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .map(Number);
    return { bond, valuationDate, pricing, scenariosBps };
  }

  async function run() {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const res = await api.price(buildRequest());
      setOut(res);
      onPriced && onPriced();
    } catch (e) {
      setError(e);
      setOut(null);
    } finally {
      setBusy(false);
    }
  }

  async function save() {
    setError(null);
    try {
      const b = await api.saveBond(bond);
      setNotice(`Saved bond ${b.id}`);
      setSaved(await api.listBonds());
    } catch (e) {
      setError(e);
    }
  }

  const r = out && out.result;
  const shifts = r ? r.scenarios : [];
  const chartSeries =
    r && shifts.length
      ? [
          {
            name: 'Full reprice',
            color: '#2563eb',
            points: [{ x: 0, y: Number(r.price.dirtyPrice) }, ...shifts.map((s) => ({ x: s.shiftBps, y: Number(s.dirtyPrice) }))].sort((a, b) => a.x - b.x),
          },
          ...(r.pricingMode !== 'curve'
            ? [
                {
                  name: 'Duration + convexity estimate',
                  color: '#d97706',
                  dashed: true,
                  points: [
                    { x: 0, y: Number(r.price.dirtyPrice) },
                    ...shifts.map((s) => ({ x: s.shiftBps, y: Number(r.price.dirtyPrice) * (1 + Number(s.durationConvexityEstimatePercent) / 100) })),
                  ].sort((a, b) => a.x - b.x),
                },
              ]
            : []),
        ]
      : [];

  return (
    <div className="layout">
      <section className="card form-card">
        <h2>Bond terms</h2>
        <div className="row">
          <Field label="Preset">
            <select onChange={(e) => e.target.value && setBond({ ...PRESETS[e.target.value] })} defaultValue={FIRST}>
              {Object.keys(PRESETS).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
          </Field>
          {saved.length > 0 && (
            <Field label="Saved bonds">
              <select
                defaultValue=""
                onChange={(e) => {
                  const b = saved.find((x) => x.id === e.target.value);
                  if (b) setBond({ ...b });
                }}
              >
                <option value="">Load…</option>
                {saved.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name || b.id}
                  </option>
                ))}
              </select>
            </Field>
          )}
        </div>
        <div className="grid2">
          <Field label="Face value">
            <input value={bond.faceValue} onChange={set('faceValue')} inputMode="decimal" />
          </Field>
          <Field label="Coupon rate" hint="decimal, 0.05 = 5%">
            <input value={bond.couponRate} onChange={set('couponRate')} inputMode="decimal" />
          </Field>
          <Field label="Issue date">
            <input type="date" value={bond.issueDate} onChange={set('issueDate')} />
          </Field>
          <Field label="Maturity date">
            <input type="date" value={bond.maturityDate} onChange={set('maturityDate')} />
          </Field>
          <Field label="Frequency">
            <select value={bond.frequency} onChange={set('frequency')}>
              {(meta?.frequencies || [1, 2, 4, 12]).map((f) => (
                <option key={f} value={f}>
                  {{ 1: 'Annual', 2: 'Semi-annual', 4: 'Quarterly', 12: 'Monthly' }[f]}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Day count">
            <select value={bond.dayCount} onChange={set('dayCount')}>
              {(meta?.dayCounts || ['ACT/ACT', 'ACT/360', 'ACT/365', '30/360']).map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
          </Field>
        </div>

        <h2>Valuation</h2>
        <Field label="Valuation / settlement date" hint="T+0, unadjusted">
          <input type="date" value={valuationDate} onChange={(e) => setValuationDate(e.target.value)} />
        </Field>
        <div className="segmented" role="tablist">
          {[
            ['yield', 'From yield'],
            ['price', 'From clean price'],
            ['curve', 'Treasury curve + spread'],
          ].map(([k, label]) => (
            <button key={k} className={mode === k ? 'active' : ''} onClick={() => setMode(k)} type="button">
              {label}
            </button>
          ))}
        </div>
        {mode === 'yield' && (
          <Field label="Yield to maturity (%)">
            <input value={yieldPct} onChange={(e) => setYieldPct(e.target.value)} inputMode="decimal" />
          </Field>
        )}
        {mode === 'price' && (
          <Field label="Clean price (per 100)">
            <input value={cleanPrice} onChange={(e) => setCleanPrice(e.target.value)} inputMode="decimal" />
          </Field>
        )}
        {mode === 'curve' && (
          <Field label="Credit spread (bps)" hint="uses the latest stored curve on or before the valuation date">
            <input value={spreadBps} onChange={(e) => setSpreadBps(e.target.value)} inputMode="decimal" />
          </Field>
        )}
        <Field label="Scenario shifts (bps)">
          <input value={scenarios} onChange={(e) => setScenarios(e.target.value)} />
        </Field>
        <div className="actions">
          <button className="primary" onClick={run} disabled={busy}>
            {busy ? 'Pricing…' : 'Price bond'}
          </button>
          <button onClick={save} type="button">
            Save bond
          </button>
        </div>
        {notice && <div className="notice">{notice}</div>}
        {error && (
          <div className="error">
            <strong>{error.kind || 'Error'}:</strong> {error.issues?.length ? '' : error.message}
            {error.issues?.length > 0 && (
              <ul>
                {error.issues.map((i, k) => (
                  <li key={k}>
                    {i.field && <code>{i.field}</code>} {i.message}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </section>

      <section className="results">
        {!r && !error && (
          <div className="card empty">
            <h2>Results</h2>
            <p>Choose a bond and a pricing method, then press <strong>Price bond</strong>.</p>
          </div>
        )}
        {r && (
          <>
            <div className="kpis">
              <Kpi label="Clean price" value={fmt(r.price.cleanPrice, 6)} sub="per 100" />
              <Kpi label="Dirty price" value={fmt(r.price.dirtyPrice, 6)} sub={`value ${fmt(r.price.dirtyValue, 2)}`} />
              <Kpi label="Accrued" value={fmt(r.price.accruedInterest, 6)} sub={`${r.price.accruedDays} days`} />
              <Kpi label="Yield to maturity" value={pct(r.yieldToMaturity, 4)} sub={r.solver ? `${r.solver.iterations} Newton steps` : r.curve ? 'implied by curve price' : 'input'} />
              <Kpi label="Modified duration" value={fmt(r.risk.modifiedDuration, 4)} sub={`Macaulay ${fmt(r.risk.macaulayDuration, 4)}`} />
              <Kpi label="Convexity" value={fmt(r.risk.convexity, 3)} sub={`DV01 ${fmt(r.risk.dv01Per100, 5)}`} />
              {r.risk.effectiveDuration && <Kpi label="Effective duration" value={fmt(r.risk.effectiveDuration, 4)} sub={`eff. convexity ${fmt(r.risk.effectiveConvexity, 3)}`} />}
            </div>

            {chartSeries.length > 0 && (
              <div className="card">
                <h2>Scenario analysis: dirty price vs. parallel {r.pricingMode === 'curve' ? 'spread' : 'yield'} shift</h2>
                <LineChart series={chartSeries} xLabel="shift (bps)" yLabel="dirty price" xFormat={(v) => `${v > 0 ? '+' : ''}${Math.round(v)}`} yFormat={(v) => v.toFixed(3)} />
                <table className="table">
                  <thead>
                    <tr>
                      <th>Shift</th>
                      <th>{r.pricingMode === 'curve' ? 'Spread (bps)' : 'Yield'}</th>
                      <th>Dirty</th>
                      <th>Clean</th>
                      <th>Δ per 100</th>
                      <th>Δ %</th>
                      {r.pricingMode !== 'curve' && <th>Dur+conv est. %</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {shifts.map((s) => (
                      <tr key={s.shiftBps}>
                        <td>{s.shiftBps > 0 ? `+${s.shiftBps}` : s.shiftBps}</td>
                        <td>{r.pricingMode === 'curve' ? fmt(s.spreadBps, 1) : pct(s.yield, 3)}</td>
                        <td>{fmt(s.dirtyPrice, 4)}</td>
                        <td>{fmt(s.cleanPrice, 4)}</td>
                        <td className={Number(s.priceChangePer100) < 0 ? 'neg' : 'pos'}>{fmt(s.priceChangePer100, 4)}</td>
                        <td>{fmt(s.percentChange, 3)}</td>
                        {r.pricingMode !== 'curve' && <td>{fmt(s.durationConvexityEstimatePercent, 3)}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            <div className="card">
              <h2>
                Cash-flow schedule <span className="muted">({r.schedule.couponCount} coupons, {r.schedule.remainingCashFlows} remaining{r.schedule.hasFrontStub ? ', front stub' : ''}{r.schedule.endOfMonth ? ', end-of-month' : ''})</span>
              </h2>
              <div className="scroll">
                <table className="table">
                  <thead>
                    <tr>
                      <th>Pay date</th>
                      <th>Accrual period</th>
                      <th>Year frac.</th>
                      <th>Coupon</th>
                      <th>Principal</th>
                      <th>t (yrs)</th>
                      {r.pricingMode === 'curve' && <th>Curve rate</th>}
                      <th>Discount factor</th>
                      <th>PV</th>
                    </tr>
                  </thead>
                  <tbody>
                    {r.cashFlows.map((c) => (
                      <tr key={c.paymentDate} className={c.status === 'paid' ? 'paid' : ''}>
                        <td>
                          {c.paymentDate}
                          {c.isStub && <span className="tag">stub</span>}
                        </td>
                        <td className="muted">
                          {c.accrualStart} → {c.accrualEnd}
                        </td>
                        <td>{fmt(c.yearFraction, 6)}</td>
                        <td>{fmt(c.coupon, 4)}</td>
                        <td>{Number(c.principal) ? fmt(c.principal, 2) : ''}</td>
                        <td>{c.timeYears ? fmt(c.timeYears, 4) : 'paid'}</td>
                        {r.pricingMode === 'curve' && <td>{c.curveRate ? pct(c.curveRate, 3) : ''}</td>}
                        <td>{c.discountFactor ? fmt(c.discountFactor, 8) : ''}</td>
                        <td>{c.presentValue ? fmt(c.presentValue, 4) : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="card audit">
              <h2>Audit record {out.id ? <span className="muted">#{out.id}</span> : null}</h2>
              <dl>
                <dt>Engine</dt>
                <dd>
                  {out.audit.engine} {out.audit.engineVersion} · commit <code>{String(out.audit.gitCommit).slice(0, 10)}</code>
                </dd>
                <dt>Input hash</dt>
                <dd>
                  <code>{out.audit.inputHash}</code>
                </dd>
                <dt>Result hash</dt>
                <dd>
                  <code>{out.audit.resultHash}</code>
                </dd>
                <dt>Market data</dt>
                <dd>{out.audit.marketData ? `${out.audit.marketData.source} · ${out.audit.marketData.curveDate}` : 'none (yield/price input)'}</dd>
                <dt>Conventions</dt>
                <dd>
                  {out.audit.conventions.dayCount}, f={out.audit.conventions.frequency}; {out.audit.conventions.schedule}; {out.audit.conventions.settlement}
                </dd>
                <dt>Computed</dt>
                <dd>
                  {out.audit.computedAt} in {out.audit.computeTimeMs.toFixed(2)} ms
                </dd>
              </dl>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
