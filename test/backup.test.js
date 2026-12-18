// Backup numbers: what the scheduled build saves, and when the pages use it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { orBackup, splitBy, readDims, INDEX_QUERY, DIMS_QUERY, EXPLORER_VALUES } from '../public/js/backup.js';
import { source } from '../public/js/api.js';
import { sourceText, backupText } from '../public/js/charts.js';
import { buildBackup } from '../scripts/build-backup.mjs';
import { DATE_FIELD, EXPLORER_FIELDS, EXPLORER_TOP_N, BACKUP_FILE } from '../public/js/config.js';

const dates = (min, max) => ({ stats: { min, max }, histogram: { buckets: [{ key: String(min), doc_count: 1 }] } });
const counts = { buckets: Array.from({ length: 9 }, (_, i) => ({ key: `V${i} [X:${i}]`, doc_count: 9 - i })) };
const MIN = Date.UTC(2015, 0, 5);
const MAX = Date.UTC(2026, 11, 1);

// Fake portal: every alias asked for gets an answer that names it.
function portal(total = 10) {
  const asked = [];
  const query = async (q, variables = {}) => {
    asked.push(q);
    if (q === INDEX_QUERY) return { analysis: { hits: { total }, aggregations: { [`data__${DATE_FIELD}`]: dates(MIN, MAX) } } };
    if (q === DIMS_QUERY) {
      return { analysis: { aggregations: { ...Object.fromEntries(EXPLORER_VALUES.map((f) => [`data__${f}`, counts])), [`data__${DATE_FIELD}`]: dates(0, 1) } } };
    }
    return { analysis: Object.fromEntries(Object.keys(variables).map((a) => [a, { alias: a }])) };
  };
  return { asked, query };
}

test('buildBackup: every block the pages look up is there, with the home page dates', async () => {
  const { asked, query } = portal();
  const b = await buildBackup(query);
  const dim = readDims(b.dims);
  assert.deepEqual([dim.min, dim.max], [MIN, MAX]);
  for (const f of Object.keys(EXPLORER_FIELDS)) {
    assert.deepEqual(Object.keys(b.by[f]), splitBy(f, dim).map((s) => s.alias), f);
  }
  assert.equal(Object.keys(b.by['Year-Month']).length, 144);
  assert.equal(Object.keys(b.by.organism).length, EXPLORER_TOP_N + 1, 'top values and Other');
  for (const f of EXPLORER_VALUES) assert.ok(asked.at(-1).includes(`data__${f} `), `${f} counted in each block`);
});

test('buildBackup: an empty portal or a failed request is an error, never an empty backup', async () => {
  await assert.rejects(buildBackup(portal(0).query), /0 samples/);
  await assert.rejects(buildBackup(async () => { throw new Error('HTTP 502'); }), /HTTP 502/);
});

// In order: once the page is on the backup it stays there.
test('orBackup: live while the portal answers; its error if there is no backup; then the backup, for good', async (t) => {
  t.mock.method(console, 'error', () => {});
  let reply = () => new Response('', { status: 404 });
  const fetched = t.mock.method(globalThis, 'fetch', async () => reply());
  const broken = async () => { throw new Error('portal down'); };

  assert.equal(await orBackup(async () => 'live', () => 'saved'), 'live');
  assert.equal(fetched.mock.callCount(), 0, 'the backup is not loaded while the portal works');
  assert.equal(backupText(source), '');

  await assert.rejects(orBackup(broken, () => 'saved'), /portal down/);
  assert.equal(backupText(source), '');

  reply = () => Response.json({ generatedAt: '2026-12-17T15:00:00.000Z', n: 5 });
  assert.equal(await orBackup(broken, (b) => b.n), 5);
  assert.equal(fetched.mock.calls.at(-1).arguments[0], BACKUP_FILE);
  assert.equal(backupText(source), 'Data portal unreachable. Showing numbers from Dec 17, 2026.');
  assert.match(sourceText(source), /^ \(data portal unreachable, backup copy from .*2026/);

  const live = t.mock.fn(async () => 'live');
  assert.equal(await orBackup(live, (b) => b.n), 5);
  assert.equal(live.mock.callCount(), 0, 'no more waiting for the portal');
  assert.equal(fetched.mock.callCount(), 2, 'the backup is loaded once');
});
