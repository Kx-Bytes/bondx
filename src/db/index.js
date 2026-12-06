'use strict';
/**
 * Repository factory: PostgreSQL when DATABASE_URL is set, otherwise memory.
 */
const { createMemoryRepository } = require('./memoryRepository');
const { createPostgresRepository } = require('./postgresRepository');

const DATE_OID = 1082;

async function createRepository(env = process.env, { retries = 30, delayMs = 1000 } = {}) {
  if (!env.DATABASE_URL) return createMemoryRepository();

  const pg = require('pg');
  pg.types.setTypeParser(DATE_OID, (v) => v); // keep DATE as 'YYYY-MM-DD'
  const pool = new pg.Pool({ connectionString: env.DATABASE_URL, max: 10 });

  // Wait for the database container to accept connections.
  for (let attempt = 1; ; attempt += 1) {
    try {
      await pool.query('SELECT 1');
      break;
    } catch (err) {
      if (attempt >= retries) throw new Error(`Database unavailable after ${retries} attempts: ${err.message}`);
      await new Promise((r) => setTimeout(r, delayMs));
    }
  }
  const repo = createPostgresRepository(pool);
  await repo.init();
  return repo;
}

module.exports = { createRepository };
