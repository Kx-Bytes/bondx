import React, { useEffect, useState } from 'react';
import { api } from './api.js';
import PricePanel from './PricePanel.jsx';
import { BatchPanel, MarketPanel, AuditPanel } from './OtherPanels.jsx';

const TABS = [
  ['price', 'Price a bond'],
  ['batch', 'Batch'],
  ['market', 'Market data'],
  ['audit', 'Audit trail'],
];

export default function App() {
  const [tab, setTab] = useState('price');
  const [health, setHealth] = useState(null);
  const [meta, setMeta] = useState(null);
  const [auditKey, setAuditKey] = useState(0);

  useEffect(() => {
    api.health().then(setHealth).catch(() => setHealth({ status: 'down' }));
    api.meta().then(setMeta).catch(() => {});
  }, []);

  return (
    <div className="app">
      <header>
        <div className="brand">
          <span className="logo">BX</span>
          <div>
            <h1>BondX</h1>
            <p>Deterministic bond pricing &amp; analytics</p>
          </div>
        </div>
        <nav>
          {TABS.map(([k, label]) => (
            <button key={k} className={tab === k ? 'active' : ''} onClick={() => setTab(k)}>
              {label}
            </button>
          ))}
        </nav>
        <div className={`status ${health?.status === 'ok' ? 'ok' : 'down'}`}>
          <i />
          {health?.status === 'ok' ? `engine ${health.engine.version} · ${health.storage}` : 'API unavailable'}
        </div>
      </header>
      <main>
        {tab === 'price' && <PricePanel meta={meta} onPriced={() => setAuditKey((k) => k + 1)} />}
        {tab === 'batch' && <BatchPanel />}
        {tab === 'market' && <MarketPanel />}
        {tab === 'audit' && <AuditPanel refreshKey={auditKey} />}
      </main>
      <footer>Prices per 100 face · T+0 settlement · unadjusted dates · decimal.js (34 digits), rounded once at output</footer>
    </div>
  );
}
