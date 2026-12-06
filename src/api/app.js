'use strict';
/**
 * Express REST API. Thin: parse HTTP → call the service → map errors to status codes.
 */
const path = require('path');
const fs = require('fs');
const express = require('express');
const { SUPPORTED_DAY_COUNTS } = require('../core/daycount');
const { SUPPORTED_FREQUENCIES, DEFAULT_SCENARIOS_BPS } = require('../core/validation');
const { ENGINE, CONVENTIONS } = require('../audit/audit');

function createApp({ service, storageKind = 'memory', staticDir } = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));
  app.use(express.text({ type: ['text/csv', 'text/plain'], limit: '10mb' }));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

  app.get('/api/health', (req, res) => {
    res.json({ status: 'ok', engine: ENGINE, storage: storageKind });
  });

  app.get('/api/meta', (req, res) => {
    res.json({
      dayCounts: SUPPORTED_DAY_COUNTS,
      frequencies: SUPPORTED_FREQUENCIES,
      defaultScenariosBps: DEFAULT_SCENARIOS_BPS,
      pricingModes: ['yield', 'price', 'curve'],
      conventions: CONVENTIONS,
    });
  });

  // ---- Bonds (FR-01)
  app.post('/api/bonds', wrap(async (req, res) => res.status(201).json(await service.registerBond(req.body))));
  app.get('/api/bonds', wrap(async (req, res) => res.json(await service.listBonds())));
  app.get(
    '/api/bonds/:id',
    wrap(async (req, res) => {
      const bond = await service.getBond(req.params.id);
      if (!bond) return res.status(404).json({ error: 'NotFound', message: 'bond not found' });
      return res.json(bond);
    }),
  );

  // ---- Market data (FR-02)
  app.post(
    '/api/market-data/treasury',
    wrap(async (req, res) => {
      const csv = typeof req.body === 'string' ? req.body : req.body && req.body.csv;
      const source = (req.body && req.body.source) || req.query.source;
      res.status(201).json(await service.importTreasuryCsv(csv, source));
    }),
  );
  app.get('/api/market-data/curves', wrap(async (req, res) => res.json(await service.listCurves())));
  app.get(
    '/api/market-data/curves/:date',
    wrap(async (req, res) => {
      const curve = await service.getCurve(req.params.date);
      if (!curve) return res.status(404).json({ error: 'NotFound', message: 'no curve for that date' });
      return res.json(curve);
    }),
  );

  // ---- Valuations (FR-05 … FR-11)
  app.post(
    '/api/valuations',
    wrap(async (req, res) => {
      const persist = req.query.persist !== 'false';
      res.json(await service.price(req.body, { persist }));
    }),
  );
  app.post(
    '/api/valuations/batch',
    wrap(async (req, res) => {
      const items = Array.isArray(req.body) ? req.body : req.body && req.body.items;
      const persist = req.query.persist === 'true';
      res.json(await service.priceBatch(items, { persist }));
    }),
  );
  app.get(
    '/api/valuations',
    wrap(async (req, res) => {
      const limit = Math.min(Math.max(Number(req.query.limit) || 50, 1), 500);
      res.json(await service.listValuations(limit));
    }),
  );
  app.get(
    '/api/valuations/:id',
    wrap(async (req, res) => {
      const v = await service.getValuation(req.params.id);
      if (!v) return res.status(404).json({ error: 'NotFound', message: 'valuation not found' });
      return res.json(v);
    }),
  );

  app.use('/api', (req, res) => res.status(404).json({ error: 'NotFound', message: 'unknown endpoint' }));

  // ---- Dashboard (built React app), if present
  if (staticDir && fs.existsSync(path.join(staticDir, 'index.html'))) {
    app.use(express.static(staticDir));
    app.get(/^(?!\/api).*/, (req, res) => res.sendFile(path.join(staticDir, 'index.html')));
  }

  // ---- Error mapping (NFR-05): known errors → 4xx with details; unknown → 500 without internals.
  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err.type === 'entity.parse.failed') {
      return res.status(400).json({ error: 'BadRequest', message: 'request body is not valid JSON' });
    }
    if (err.type === 'entity.too.large') {
      return res.status(413).json({ error: 'PayloadTooLarge', message: 'request body too large' });
    }
    if (err.status && err.status < 500) {
      return res.status(err.status).json({ error: err.name, message: err.message, issues: err.issues });
    }
    // eslint-disable-next-line no-console
    console.error(err);
    return res.status(500).json({ error: 'InternalError', message: 'unexpected server error' });
  });

  return app;
}

module.exports = { createApp };
