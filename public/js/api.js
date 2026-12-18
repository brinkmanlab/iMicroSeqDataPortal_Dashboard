// GraphQL access. Proxy first (edge-cached, compressed), portal API directly if that fails or is slow.
import { API_PROXY, API_DIRECT, HEDGE_MS, PORTAL_TIMEOUT_MS, DATE_FIELD, PORTAL_EXPLORER_URL, TOP_LEVEL_FIELDS } from './config.js';

const memo = new Map(); // same query twice in one page view -> one request

// Where the page's data came from, for the footer. at = when it was fetched from the portal.
// state: 'loading', 'live' (fetched for this visit), 'cached' (up to an hour old) or 'backup' (portal down,
// numbers from the last scheduled build: backup.js).
// Several answers: one cached answer makes the page 'cached', one backup 'backup', and the oldest time counts.
export const source = { state: null, at: null };
const RANK = ['live', 'cached', 'backup'];

export function setSource(state, at) {
  if (RANK.indexOf(state) >= RANK.indexOf(source.state)) source.state = state;
  if (at && (!source.at || at < source.at)) source.at = at;
  globalThis.document?.dispatchEvent(new Event('datasource'));
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function post(url, body, signal) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body, signal });
  if (!res.ok) throw new Error(`GraphQL ${res.status}`);
  const json = await res.json();
  if (json.errors?.length) throw new Error(json.errors.map((e) => e.message).join('; '));
  return {
    data: json.data,
    state: res.headers.get('x-cache') === 'HIT' ? 'cached' : 'live',
    at: res.headers.get('x-fetched-at') || new Date().toISOString(),
  };
}

// Proxy failed, or no answer after HEDGE_MS -> also ask the portal directly, first good answer wins.
// A slow proxy request is left running (the Worker caches its answer); a slow direct one is cancelled.
// Both failed -> one last try, directly.
async function ask(body, signal) {
  const proxy = post(API_PROXY, body);
  const early = await Promise.race([proxy.catch(() => null), wait(HEDGE_MS)]);
  if (early) return early;
  try {
    return await Promise.any([proxy, post(API_DIRECT, body, signal)]);
  } catch {
    await wait(800);
    return post(API_DIRECT, body, signal);
  }
}

// ask(), but no answer after PORTAL_TIMEOUT_MS is a failure: a portal that hangs never fails by itself.
async function run(body) {
  const stop = new AbortController();
  let timer;
  const late = new Promise((_, fail) => {
    timer = setTimeout(() => fail(new Error(`No answer from the data portal after ${PORTAL_TIMEOUT_MS / 1000} s`)), PORTAL_TIMEOUT_MS);
  });
  try {
    return await Promise.race([ask(body, stop.signal), late]);
  } finally {
    clearTimeout(timer);
    stop.abort();
  }
}

export function gql(query, variables = {}) {
  const body = JSON.stringify({ query, variables });
  if (!memo.has(body)) {
    if (!source.state) setSource('loading');
    const p = run(body).then(({ data, state, at }) => {
      setSource(state, at);
      return data;
    });
    p.catch(() => {
      memo.delete(body); // let a retry button try again
      if (source.state === 'loading') setSource(null);
    });
    memo.set(body, p);
  }
  return memo.get(body);
}

// ─── SQON helpers (filters must always be groups) ────────────────────────────

// Field names: data.<field> in filters and data__<field> in aggregations, except TOP_LEVEL_FIELDS (bare name).
const TOP = new Set(TOP_LEVEL_FIELDS);
export const sqonField = (f) => (TOP.has(f) ? f : `data.${f}`);
export const aggField = (f) => (TOP.has(f) ? f : `data__${f}`);

// Nested 'and' groups are flattened, so portal explorer links show one plain list of filters.
export const and = (...content) => ({ op: 'and', content: content.filter(Boolean).flatMap((c) => (c.op === 'and' ? c.content : [c])) });
export const isIn = (field, values) => ({ op: 'in', content: { fieldName: sqonField(field), value: values } });
export const not = (...content) => ({ op: 'not', content });
export const or = (...content) => ({ op: 'or', content: content.filter(Boolean) });
export const dateRange = (startMs, endMs) => and(
  { op: '>=', content: { fieldName: `data.${DATE_FIELD}`, value: startMs } },
  { op: '<', content: { fieldName: `data.${DATE_FIELD}`, value: endMs } },
);

// Date filter for a period key: 'YYYY' (that year) or 'YYYY-MM' (that month).
export function periodRange(key) {
  const [y, m] = key.split('-').map(Number);
  return m ? dateRange(Date.UTC(y, m - 1, 1), Date.UTC(y, m, 1)) : dateRange(Date.UTC(y, 0, 1), Date.UTC(y + 1, 0, 1));
}

// Portal explorer page showing the records that match a SQON (same format as the API's).
export const portalUrl = (sqon) => `${PORTAL_EXPLORER_URL}?filters=${encodeURIComponent(JSON.stringify(sqon))}`;

// Calendar months [start, end) between two epoch-ms dates, as { key: 'YYYY-MM', start, end }.
export function months(minMs, maxMs) {
  const out = [];
  const d = new Date(minMs);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  while (Date.UTC(y, m, 1) <= maxMs) {
    const start = Date.UTC(y, m, 1);
    const end = Date.UTC(y, m + 1, 1);
    out.push({ key: new Date(start).toISOString().slice(0, 7), start, end });
    m += 1;
    if (m === 12) { m = 0; y += 1; }
  }
  return out;
}

export function years(minMs, maxMs) {
  const out = [];
  for (let y = new Date(minMs).getUTCFullYear(); y <= new Date(maxMs).getUTCFullYear(); y++) {
    out.push({ key: String(y), start: Date.UTC(y, 0, 1), end: Date.UTC(y + 1, 0, 1) });
  }
  return out;
}

// One query, one aliased block per period/filter: aliases(list of {alias, sqon}, inner selection).
function aliasedQuery(list, inner) {
  const decl = list.map((a) => `$${a.alias}: JSON`).join(', ');
  const body = list
    .map((a) => `${a.alias}: aggregations(filters: $${a.alias}, aggregations_filter_themselves: true) { ${inner} }`)
    .join('\n');
  const variables = Object.fromEntries(list.map((a) => [a.alias, a.sqon]));
  return { query: `query(${decl}) { analysis { ${body} } }`, variables };
}

// Same, split into requests of `size` blocks so each body stays under the proxy's 64 KB limit.
export function aliasedParts(list, inner, size = 80) {
  const parts = [];
  for (let i = 0; i < list.length; i += size) parts.push(aliasedQuery(list.slice(i, i + size), inner));
  return parts;
}

const analysisOf = ({ query, variables }) => gql(query, variables).then((d) => d.analysis);
export const aliased = (list, inner) => analysisOf(aliasedQuery(list, inner));
export const aliasedMany = async (list, inner, size) =>
  Object.assign({}, ...(await Promise.all(aliasedParts(list, inner, size).map(analysisOf))));

// Every stored value and its count, for each field, in one query (aggregation buckets).
// Find samples (home page) and the Worker send the same text, so they share the Worker's cache.
export const bucketsQuery = (fields) =>
  `{ analysis { aggregations { ${fields.map((f) => `${aggField(f)} { buckets(max: 5000) { key doc_count } }`).join(' ')} } } }`;

// Every portal field: { field: { name, type: 'keyword' | 'long' | 'date' | ..., isArray } }.
export function fieldList() {
  return gql('{ analysis { configs { extended } } }').then((d) => Object.fromEntries(
    d.analysis.configs.extended
      .filter((f) => f.fieldName.startsWith('data.') && ['keyword', 'long', 'date', 'integer', 'float', 'double'].includes(f.type))
      .map((f) => [f.fieldName.slice(5), { name: f.displayName, type: f.type, isArray: f.isArray }]),
  ));
}
