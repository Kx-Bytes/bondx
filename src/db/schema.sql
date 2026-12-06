-- BondX persistence schema (PostgreSQL). Idempotent: safe to run on every start.

CREATE TABLE IF NOT EXISTS bonds (
  id          TEXT PRIMARY KEY,
  name        TEXT,
  terms       JSONB NOT NULL,          -- normalised bond terms (decimals as strings)
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One row per (curve date, source, tenor). NUMERIC keeps rates exact.
CREATE TABLE IF NOT EXISTS market_rates (
  curve_date   DATE        NOT NULL,
  source       TEXT        NOT NULL,
  tenor_years  NUMERIC(12, 8) NOT NULL,
  rate         NUMERIC(14, 10) NOT NULL,  -- decimal rate, 0.045 = 4.5%
  imported_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (curve_date, source, tenor_years)
);

-- Append-only audit trail of every valuation produced.
CREATE TABLE IF NOT EXISTS valuations (
  id              BIGSERIAL PRIMARY KEY,
  bond_id         TEXT,
  valuation_date  DATE NOT NULL,
  pricing_mode    TEXT NOT NULL,
  input_hash      CHAR(64) NOT NULL,
  result_hash     CHAR(64) NOT NULL,
  engine_version  TEXT NOT NULL,
  git_commit      TEXT NOT NULL,
  market_source   TEXT,
  market_date     DATE,
  request         JSONB NOT NULL,
  result          JSONB NOT NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS valuations_input_hash_idx ON valuations (input_hash);
CREATE INDEX IF NOT EXISTS valuations_created_idx ON valuations (created_at);
