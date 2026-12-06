'use strict';
/**
 * HTTP server entry point.
 *   PORT          (default 8080)
 *   DATABASE_URL  PostgreSQL connection string; in-memory store when absent
 *   SEED_SAMPLE_DATA=true  import the sample Treasury curve + bonds on start
 */
const fs = require('fs');
const path = require('path');
const { createRepository } = require('./db');
const { createValuationService } = require('./services/valuationService');
const { createApp } = require('./api/app');

const ROOT = path.join(__dirname, '..');

async function seed(service) {
  const csv = fs.readFileSync(path.join(ROOT, 'data', 'treasury_par_yield_curve_sample.csv'), 'utf8');
  await service.importTreasuryCsv(csv, 'Sample: Treasury par yield curve layout (illustrative)');
  const sample = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'sample_bonds.json'), 'utf8'));
  for (const item of sample.items) {
    if (item.bond && item.bond.id) {
      try {
        await service.registerBond(item.bond);
      } catch {
        /* sample file deliberately contains invalid bonds */
      }
    }
  }
}

async function main() {
  const repo = await createRepository();
  const service = createValuationService({ repo });
  if (process.env.SEED_SAMPLE_DATA === 'true') await seed(service);

  const app = createApp({ service, storageKind: repo.kind, staticDir: path.join(ROOT, 'public') });
  const port = Number(process.env.PORT) || 8080;
  const server = app.listen(port, () => {
    // eslint-disable-next-line no-console
    console.log(`BondX listening on http://localhost:${port} (storage: ${repo.kind})`);
  });

  const shutdown = () => server.close(() => repo.close().finally(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

if (require.main === module) {
  main().catch((err) => {
    // eslint-disable-next-line no-console
    console.error(err);
    process.exit(1);
  });
}

module.exports = { seed };
