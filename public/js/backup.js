// Backup numbers for when the data portal is down: the queries behind the home page and the sample
// breakdown, shared by the pages and the scheduled build (scripts/build-backup.mjs), which saves their
// answers in public/data/backup.json. No DOM here: the build runs it in Node.
import { and, isIn, dateRange, months, years, setSource } from './api.js';
import { trimBrackets } from './rules.js';
import { DATE_FIELD, ACTIVE_DAYS, EXPLORER_FIELDS, EXPLORER_TOP_N, BACKUP_FILE } from './config.js';

const DAY = 86400000;
const TIME = { Year: years, 'Year-Month': months };
export const isTime = (f) => f in TIME;
export const EXPLORER_VALUES = Object.keys(EXPLORER_FIELDS).filter((f) => !isTime(f)); // fields with stored values

// ─── Queries ─────────────────────────────────────────────────────────────────

const DATES = `data__${DATE_FIELD} { stats { min max } histogram(interval: ${DAY}) { buckets { key doc_count } } }`;
export const countsOf = (fields) => fields.map((f) => `data__${f} { buckets(max: 5000) { key doc_count } }`).join('\n');

// Home page: hero cards, map, cumulative chart, environmental sites.
const SITE_SOURCE = ['data.geo_loc_latitude', 'data.geo_loc_longitude', 'data.geo_loc_name_state_province_territory'];
export const INDEX_QUERY = `query($recent: JSON) { analysis {
  hits(first: 0) { total }
  aggregations(aggregations_filter_themselves: true) {
    data__geo_loc_name_site { buckets(max: 5000) { key doc_count top_hits(_source: ${JSON.stringify(SITE_SOURCE)}, size: 1) } }
    data__organism { buckets { key doc_count } }
    data__sample_collected_by_organisation_name { buckets { key doc_count } }
    data__environmental_site { buckets { key doc_count } }
    ${DATES}
  }
  recentHits: hits(filters: $recent, first: 0) { total }
  recent: aggregations(filters: $recent, aggregations_filter_themselves: true) {
    data__geo_loc_name_site { buckets(max: 5000) { key } }
  }
} }`;
export function indexVars() {
  const today = Math.floor(Date.now() / DAY) * DAY; // UTC midnight: same query, same cache entry all day
  return { recent: { op: 'and', content: [{ op: '>=', content: { fieldName: `data.${DATE_FIELD}`, value: today - ACTIVE_DAYS * DAY } }] } };
}

// Sample breakdown: every field's values, the date range and daily counts.
export const DIMS_QUERY = `{ analysis { aggregations(aggregations_filter_themselves: true) {
  ${countsOf(EXPLORER_VALUES)}
  ${DATES}
} } }`;

// Answer to DIMS_QUERY -> { dims: { field: [{ label, raw: [keys], n }] sorted by n }, min, max, daily }.
// Values are merged by name without the [ontology id].
export function readDims(a) {
  const dims = {};
  for (const f of EXPLORER_VALUES) dims[f] = mergeBuckets(a[`data__${f}`].buckets);
  const d = a[`data__${DATE_FIELD}`];
  return { dims, min: d.stats.min, max: d.stats.max, daily: d.histogram.buckets.map((b) => [Number(b.key), b.doc_count]) };
}

function mergeBuckets(buckets) {
  const by = new Map();
  for (const b of buckets) {
    if (b.key === '__missing__') continue;
    const k = trimBrackets(b.key) || b.key;
    const e = by.get(k) || { label: k, raw: [], n: 0 };
    e.raw.push(b.key);
    e.n += b.doc_count;
    by.set(k, e);
  }
  return [...by.values()].sort((a, b) => b.n - a.n);
}

// Filters that split the samples by one field, for aliasedMany: [{ alias, sqon, key }].
// Time field: one per period. Other fields: one per top value, one for all the rest ("Other").
export function splitBy(field, { dims, min, max }) {
  if (isTime(field)) return TIME[field](min, max).map((p, i) => ({ alias: `p${i}`, sqon: dateRange(p.start, p.end), key: p.key }));
  const blocks = dims[field].slice(0, EXPLORER_TOP_N).map((v, i) => ({ alias: `s${i}`, sqon: and(isIn(field, v.raw)), key: v.label }));
  const rest = dims[field].slice(EXPLORER_TOP_N).flatMap((v) => v.raw);
  if (rest.length) blocks.push({ alias: 'other', sqon: and(isIn(field, rest)), key: 'Other' });
  return blocks;
}

// ─── Use on the pages ────────────────────────────────────────────────────────

// backup.json: { generatedAt, index: answer to INDEX_QUERY, dims: answer to DIMS_QUERY,
//   by: { field: { alias (from splitBy): counts of every other field } } }
let file;
function getBackup() {
  file ??= fetch(BACKUP_FILE).then((r) => {
    if (!r.ok) throw new Error(`${BACKUP_FILE} ${r.status}`);
    return r.json();
  });
  file.catch(() => { file = null; });
  return file;
}

// live() from the portal; if that fails, saved(backup). After one failure the page stays on the backup
// until it is reloaded, so nobody waits for the portal again on every click.
let down = false;
export async function orBackup(live, saved) {
  let error;
  if (!down) {
    try {
      return await live();
    } catch (err) {
      console.error(err);
      error = err;
    }
  }
  let b;
  try {
    b = await getBackup();
  } catch (err) {
    throw error ?? err; // no backup either: the panel shows why the portal failed
  }
  down = true;
  setSource('backup', b.generatedAt);
  return saved(b);
}
