import React, { useEffect, useState } from 'react';
import { api, fmt, pct } from './api.js';
import LineChart from './LineChart.jsx';

const EXAMPLE_BATCH = [
  { bond: { id: 'A', faceValue: '1000', couponRate: '0.05', issueDate: '2020-01-15', maturityDate: '2030-01-15', frequency: 2, dayCount: 'ACT/ACT' }, valuationDate: '2024-12-13', pricing: { mode: 'yield', yield: '0.045' } },
  { bond: { id: 'B', faceValue: '1000', couponRate: '0.03', issueDate: '2021-06-01', maturityDate: '2028-06-01', frequency: 2, dayCount: '30/360' }, valuationDate: '2024-12-13', pricing: { mode: 'price', cleanPrice: '95.2' } },
  { bond: { id: 'C', faceValue: '1000', couponRate: '0.06', issueDate: '2023-01-10', maturityDate: '2026-01-10', frequency: 4, dayCount: 'ACT/360' }, valuationDate: '2024-12-13', pricing: { mode: 'curve', spreadBps: '150' } },
  { bond: { id: 'BAD', faceValue: '1000', couponRate: '0.05', issueDate: '2030-01-01', maturityDate: '2025-01-01', frequency: 2, dayCount: 'ACT/ACT' }, valuationDate: '2024-12-13', pricing: { mode: 'yield', yield: '0.05' } },
];

// Client-side synthetic generator so reviewers can stress the batch endpoint from the UI.
function synthetic(n, seed = 7) {
  let s = seed;
  const r = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
  const dcs = ['ACT/ACT', 'ACT/360', 'ACT/365', '30/360'];
  const modes = ['yield', 'price', 'curve'];
  return Array.from({ length: n }, (_, i) => {
    const y = 2016 + Math.floor(r() * 8);
    // keep every bond alive on the 2024-12-13 valuation date (maturity >= 2026)
    const term = Math.max([3, 5, 7, 10, 20, 30][Math.floor(r() * 6)], 2026 - y);
    const md = `${String(1 + Math.floor(r() * 12)).padStart(2, '0')}-${String(1 + Math.floor(r() * 28)).padStart(2, '0')}`;
    const mode = modes[i % 3];
    return {
      bond: { id: `SYN-${i}`, faceValue: '1000', couponRate: (r() * 0.09).toFixed(4), issueDate: `${y}-${md}`, maturityDate: `${y + term}-${md}`, frequency: [1, 2, 4, 12][Math.floor(r() * 4)], dayCount: dcs[Math.floor(r() * 4)] },
      valuationDate: '2024-12-13',
      pricing: mode === 'yield' ? { mode, yield: (0.01 + r() * 0.08).toFixed(5) } : mode === 'price' ? { mode, cleanPrice: (85 + r() * 25).toFixed(3) } : { mode, spreadBps: String(Math.round(r() * 300)) },
      scenariosBps: [],
    };
  });
}

export function BatchPanel() {
  const [text, setText] = useState(JSON.stringify(EXAMPLE_BATCH, null, 2));
  const [res, setRes] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  async function run(items) {
    setBusy(true);
    setError(null);
    try {
      setRes(await api.batch(items || JSON.parse(text)));
    } catch (e) {
      setError(e.message);
      setRes(null);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="stack">
      <section className="card">
        <h2>Batch pricing</h2>
        <p className="muted">Paste a JSON array of valuation requests (same schema as POST /api/valuations/batch). Invalid records are reported individually and never stop the batch.</p>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={12} spellCheck={false} />
        <div className="actions">
          <button className="primary" onClick={() => run()} disabled={busy}>
            {busy ? 'Running…' : 'Price batch'}
          </button>
          <button onClick={() => run(synthetic(1000))} disabled={busy}>
            Run 1,000 synthetic bonds
          </button>
        </div>
        {error && <div className="error">{error}</div>}
      </section>
      {res && (
        <section className="card">
          <div className="kpis compact">
            <div className="kpi">
              <div className="kpi-label">Records</div>
              <div className="kpi-value">{res.summary.total}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Priced</div>
              <div className="kpi-value pos">{res.summary.succeeded}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Rejected</div>
              <div className="kpi-value neg">{res.summary.failed}</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Server time</div>
              <div className="kpi-value">{res.summary.elapsedMs.toFixed(0)} ms</div>
            </div>
            <div className="kpi">
              <div className="kpi-label">Throughput</div>
              <div className="kpi-value">{res.summary.throughputPerSec}/s</div>
            </div>
          </div>
          <div className="scroll tall">
            <table className="table">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Bond</th>
                  <th>Mode</th>
                  <th>Clean</th>
                  <th>Dirty</th>
                  <th>YTM</th>
                  <th>Mod. dur.</th>
                  <th>Convexity</th>
                  <th>Status</th>
                </tr>
              </thead>
              <tbody>
                {res.results.slice(0, 500).map((r) => (
                  <tr key={r.index}>
                    <td>{r.index}</td>
                    <td>{r.bondId}</td>
                    <td>{r.ok ? r.result.pricingMode : ''}</td>
                    <td>{r.ok ? fmt(r.result.price.cleanPrice, 4) : ''}</td>
                    <td>{r.ok ? fmt(r.result.price.dirtyPrice, 4) : ''}</td>
                    <td>{r.ok ? pct(r.result.yieldToMaturity, 3) : ''}</td>
                    <td>{r.ok ? fmt(r.result.risk.modifiedDuration, 3) : ''}</td>
                    <td>{r.ok ? fmt(r.result.risk.convexity, 2) : ''}</td>
                    <td className={r.ok ? 'pos' : 'neg'}>{r.ok ? 'priced' : `${r.error.type}: ${r.error.message}`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {res.results.length > 500 && <p className="muted">Showing first 500 of {res.results.length} rows.</p>}
          </div>
        </section>
      )}
    </div>
  );
}

export function MarketPanel() {
  const [curves, setCurves] = useState([]);
  const [selected, setSelected] = useState(null);
  const [curve, setCurve] = useState(null);
  const [msg, setMsg] = useState(null);

  const refresh = () =>
    api.curves().then((c) => {
      setCurves(c);
      if (c.length && !selected) setSelected(c[0].curveDate);
    });
  useEffect(() => {
    refresh().catch(() => {});
  }, []);
  useEffect(() => {
    if (selected) api.curve(selected).then(setCurve).catch(() => setCurve(null));
  }, [selected]);

  async function upload(e) {
    const file = e.target.files[0];
    if (!file) return;
    try {
      const r = await api.importCsv(await file.text());
      setMsg(`Imported ${r.imported} curve(s)${r.rejected.length ? `, rejected ${r.rejected.length} row(s)` : ''}.`);
      refresh();
    } catch (err) {
      setMsg(`Import failed: ${err.message}`);
    }
  }

  return (
    <div className="layout">
      <section className="card form-card">
        <h2>Treasury par yield curves</h2>
        <p className="muted">Upload the Daily Treasury Par Yield Curve CSV from home.treasury.gov. Each valuation records the curve date, source and a checksum.</p>
        <input type="file" accept=".csv,text/csv" onChange={upload} />
        {msg && <div className="notice">{msg}</div>}
        <table className="table">
          <thead>
            <tr>
              <th>Date</th>
              <th>Source</th>
              <th>Tenors</th>
            </tr>
          </thead>
          <tbody>
            {curves.map((c) => (
              <tr key={c.curveDate + c.source} className={c.curveDate === selected ? 'selected' : ''} onClick={() => setSelected(c.curveDate)}>
                <td>{c.curveDate}</td>
                <td className="muted">{c.source}</td>
                <td>{c.tenors}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <section className="results">
        {curve && (
          <div className="card">
            <h2>Curve {curve.curveDate}</h2>
            <LineChart
              series={[{ name: 'Par yield', color: '#2563eb', points: curve.points.map((p) => ({ x: Number(p.tenorYears), y: Number(p.rate) * 100 })) }]}
              xLabel="tenor (years)"
              yLabel="yield %"
              xFormat={(v) => (v < 1 ? `${Math.round(v * 12)}m` : `${Math.round(v)}y`)}
              yFormat={(v) => `${v.toFixed(2)}%`}
            />
            <p className="muted">Linear interpolation between tenors, flat extrapolation; discounting uses semi-annual compounding on ACT/365F time plus the credit spread.</p>
          </div>
        )}
      </section>
    </div>
  );
}

export function AuditPanel({ refreshKey }) {
  const [rows, setRows] = useState([]);
  const [detail, setDetail] = useState(null);
  useEffect(() => {
    api.valuations().then(setRows).catch(() => {});
  }, [refreshKey]);
  return (
    <div className="stack">
      <section className="card">
        <h2>Valuation audit trail</h2>
        <p className="muted">Every persisted valuation stores its full request, result, input/result hashes, engine version, commit and market-data provenance.</p>
        <div className="scroll tall">
          <table className="table">
            <thead>
              <tr>
                <th>ID</th>
                <th>Bond</th>
                <th>Valuation date</th>
                <th>Mode</th>
                <th>Market data</th>
                <th>Input hash</th>
                <th>Engine</th>
                <th>Created</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id} onClick={() => api.valuation(r.id).then(setDetail)} className="clickable">
                  <td>{r.id}</td>
                  <td>{r.bondId || '—'}</td>
                  <td>{r.valuationDate}</td>
                  <td>{r.pricingMode}</td>
                  <td>{r.marketDate ? `${r.marketDate}` : '—'}</td>
                  <td>
                    <code>{r.inputHash.slice(0, 16)}…</code>
                  </td>
                  <td>{r.engineVersion}</td>
                  <td className="muted">{r.createdAt}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      {detail && (
        <section className="card">
          <h2>Valuation #{detail.id}</h2>
          <pre className="json">{JSON.stringify({ request: detail.request, audit: detail.result.audit, price: detail.result.result.price, risk: detail.result.result.risk }, null, 2)}</pre>
        </section>
      )}
    </div>
  );
}
