# BondX: one-command entry points.
GIT_COMMIT := $(shell git rev-parse HEAD 2>/dev/null || echo unknown)
export GIT_COMMIT

.PHONY: run run-lite test test-local test-pg bench local fixtures down clean

## Build and run everything (PostgreSQL + API + dashboard), price the sample set, serve on :8080
run:
	docker compose up --build

## Same, single container with the in-memory store (no PostgreSQL)
run-lite:
	docker build --target runtime --build-arg GIT_COMMIT=$(GIT_COMMIT) -t bondx:latest .
	docker run --rm -p 8080:8080 bondx:latest

## Full automated test suite inside the pinned container toolchain
test:
	docker build --target test -t bondx:test .
	docker run --rm bondx:test

## Test suite on the host (Node 20.18+)
test-local:
	npm ci && npm test

## Repository tests against the real PostgreSQL from docker compose
test-pg:
	docker compose up -d db
	docker compose exec -T db sh -c 'until pg_isready -U bondx; do sleep 1; done; psql -U bondx -tc "SELECT 1 FROM pg_database WHERE datname = '\''bondx_test'\''" | grep -q 1 || psql -U bondx -c "CREATE DATABASE bondx_test"'
	TEST_DATABASE_URL=postgresql://bondx:bondx@localhost:5432/bondx_test npx jest tests/integration/postgres.test.js

## Performance benchmarks (writes benchmarks/results.json)
bench:
	npm run bench

## Run without Docker: build the dashboard, price the sample set, start the server
local:
	npm ci && npm --prefix frontend ci && npm --prefix frontend run build
	npm run sample && SEED_SAMPLE_DATA=true npm start

## Regenerate the QuantLib parity fixtures (needs Python 3 + QuantLib==1.36)
fixtures:
	pip install -r tests/reference/requirements.txt
	python3 tests/reference/generate_quantlib_fixtures.py

down:
	docker compose down -v

clean:
	rm -rf node_modules frontend/node_modules public out coverage
