// Thin fetch wrapper: every non-2xx response becomes an Error carrying the
// server's message and field-level issues, so the UI can show them verbatim.
async function call(method, url, body, contentType = 'application/json') {
  const res = await fetch(url, {
    method,
    headers: body !== undefined ? { 'Content-Type': contentType } : undefined,
    body: body === undefined ? undefined : contentType === 'application/json' ? JSON.stringify(body) : body,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.message || `HTTP ${res.status}`);
    err.issues = data.issues || [];
    err.kind = data.error;
    throw err;
  }
  return data;
}

export const api = {
  health: () => call('GET', '/api/health'),
  meta: () => call('GET', '/api/meta'),
  listBonds: () => call('GET', '/api/bonds'),
  saveBond: (bond) => call('POST', '/api/bonds', bond),
  price: (req) => call('POST', '/api/valuations', req),
  batch: (items) => call('POST', '/api/valuations/batch', { items }),
  curves: () => call('GET', '/api/market-data/curves'),
  curve: (date) => call('GET', `/api/market-data/curves/${date}`),
  importCsv: (csv) => call('POST', '/api/market-data/treasury', csv, 'text/csv'),
  valuations: () => call('GET', '/api/valuations?limit=100'),
  valuation: (id) => call('GET', `/api/valuations/${id}`),
};

export const fmt = (v, dp = 4) => (v === null || v === undefined || v === '' ? '—' : Number(v).toFixed(dp));
export const pct = (v, dp = 4) => (v === null || v === undefined ? '—' : `${(Number(v) * 100).toFixed(dp)}%`);
