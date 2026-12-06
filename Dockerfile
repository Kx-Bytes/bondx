# syntax=docker/dockerfile:1
# BondX production image: React dashboard + Express API + pricing engine in one container.
# Every dependency is pinned (base image tag + package-lock.json files, installed with `npm ci`).

ARG NODE_IMAGE=node:20.18.1-alpine3.20

# ---- 1. Build the dashboard (Vite → static files)
FROM ${NODE_IMAGE} AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- 2. Production dependencies only
FROM ${NODE_IMAGE} AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund

# ---- 3. Test image: `make test` runs the full suite inside the same pinned toolchain
FROM ${NODE_IMAGE} AS test
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY src ./src
COPY tests ./tests
COPY data ./data
COPY benchmarks ./benchmarks
CMD ["npx", "jest", "--ci"]

# ---- 4. Runtime
FROM ${NODE_IMAGE} AS runtime
ENV NODE_ENV=production \
    PORT=8080
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json ./
COPY src ./src
COPY data ./data
COPY --from=frontend /build/public ./public
RUN mkdir -p /app/out && chown node:node /app/out
ARG GIT_COMMIT=unknown
ENV GIT_COMMIT=${GIT_COMMIT}
USER node
EXPOSE 8080
HEALTHCHECK --interval=10s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1:8080/api/health || exit 1
# End-to-end sample evaluation first (fails the container on a regression), then serve the dashboard.
CMD ["sh", "-c", "node src/cli/run-sample.js && SEED_SAMPLE_DATA=true exec node src/server.js"]
