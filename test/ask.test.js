// Find samples (home page): the Worker half (prompt, schema, request checks, Claude and Turnstile calls with a fake fetch)
// and the page half (matching words to stored values, chips, SQON). No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as worker from '../cf-worker/ask.ts';
import {
  VOCAB_QUERY, norm, vocabFrom, matchValues, resolve, buildSqon, idQuery, idChips, suggestions, missText, chipFor,
} from '../public/js/ask.js';
import { aggField } from '../public/js/api.js';
import { ASK_FIELDS, ASK_NAME_FIELDS, ASK_MAX_VALUES, ASK_MAX_CHARS, ASK_MODEL, DATE_FIELD, ASK_POPULATION_FIELD } from '../public/js/config.js';

const b = (key, doc_count = 1) => ({ key, doc_count });
const AGGS = {
  data__organism: { buckets: [b('Severe acute respiratory syndrome coronavirus 2 [NCBITaxon:2697049]', 900), b('Influenza A virus [NCBITaxon:11320]', 50), b('Influenza B virus [NCBITaxon:11520]', 40), b('Not Applicable [GENEPIO:0001619]', 3)] },
  data__geo_loc_name_state_province_territory: { buckets: [b('Alberta [GAZ:00002566]', 300), b('Ontario [GAZ:00002563]', 500), b('Ontario', 2)] },
  data__environmental_material: { buckets: [b('Wastewater [ENVO:00002001]', 1000), b('Primary sludge [ENVO:00002057]', 40), b('Surface water [ENVO:00002042]', 7), b('__missing__', 4)] },
  data__environmental_site: { buckets: [b('Wastewater treatment plant [ENVO:00002272]', 800), b('Surface water [ENVO:00002042]', 6), b('Long-term care facility [ENVO:01000932]', 60)] },
  data__gene_symbol_1: { buckets: [b('N', 10), b('E', 5)] },
  data__geo_loc_name_site: { buckets: [b('Banff WWTP', 1758), b('BANFF WWTP', 2), b('Humber WWTP: City of Toronto WWTP', 30), b('Highland Creek Treatment Plant: Highland Creek Treatment Plant', 20)] },
  data__geo_loc_name_city: { buckets: [b('Banff', 1758), b('Toronto', 50)] },
  organization: { buckets: [b('ON_QPCR_OWSC', 149010), b('PHAC-NWMP', 52105)] },
};
const V = vocabFrom(AGGS);
const answer = (a) => ({ ok: true, reason: 'none', filters: [], has: [], date_from: '', date_to: '', population_min: null, population_max: null, ids: [], notes: [], ...a });

// ─── Worker ──────────────────────────────────────────────────────────────────

test('page and Worker send the same field-values query (one cached answer)', () => {
  assert.equal(worker.VOCAB_QUERY, VOCAB_QUERY);
  for (const f of [...Object.keys(ASK_FIELDS), ...Object.keys(ASK_NAME_FIELDS)]) assert.match(VOCAB_QUERY, new RegExp(` ${aggField(f)} \\{`));
  assert.match(VOCAB_QUERY, / organization \{ buckets/, 'study ID is top level: no data__ prefix');
});

test('schema: every object closed and fully required; fields limited to the configured ones', () => {
  const walk = (s) => {
    if (s.type === 'object') {
      assert.equal(s.additionalProperties, false);
      assert.deepEqual(s.required, Object.keys(s.properties));
      Object.values(s.properties).forEach(walk);
    }
    if (s.items) walk(s.items);
  };
  walk(worker.SCHEMA);
  assert.deepEqual(worker.SCHEMA.properties.filters.items.properties.field.enum, [...Object.keys(ASK_FIELDS), ...Object.keys(ASK_NAME_FIELDS)]);
  assert.ok(!JSON.stringify(worker.SCHEMA).match(/"(minimum|maximum|minLength|maxLength)"/), 'no constraints structured outputs rejects');
  assert.deepEqual(Object.keys(worker.reject('unclear')), Object.keys(worker.SCHEMA.properties));
});

test('prompt: live values without ontology ids, null terms or repeats; names and has fields listed', () => {
  const p = worker.buildPrompt(AGGS);
  assert.match(p, /- organism \(Organism\): Severe acute respiratory syndrome coronavirus 2 \| Influenza A virus \| Influenza B virus\n/);
  assert.match(p, /- geo_loc_name_state_province_territory \(Province\/Territory\): Alberta \| Ontario\n/);
  assert.match(p, /- viral_lineage \(Viral lineage\): \(no values yet\)/);
  assert.match(p, /- organization \(Study ID\): ON_QPCR_OWSC \| PHAC-NWMP\n/);
  assert.doesNotMatch(p, /Not Applicable|__missing__|\[GAZ/);
  assert.match(p, /geo_loc_name_site \(Site\)/);
  assert.match(p, /ph_measurement_value \(pH\)/);
  const many = { data__organism: { buckets: Array.from({ length: 60 }, (_, i) => b(`v${i}`)) } };
  assert.equal(worker.valueLines(many)[0].split(' | ').length, ASK_MAX_VALUES);
});

test('readRequest: spaces collapsed, control characters gone, too long or bad JSON -> empty', () => {
  assert.deepEqual(worker.readRequest('{"q":"  flu\\n\\u0000 in  BC ","token":"t"}'), { q: 'flu in BC', token: 't' });
  assert.equal(worker.readRequest(JSON.stringify({ q: 'x'.repeat(ASK_MAX_CHARS + 1) })).q, '');
  assert.equal(worker.readRequest(JSON.stringify({ q: 'x'.repeat(ASK_MAX_CHARS) })).q.length, ASK_MAX_CHARS);
  assert.deepEqual(worker.readRequest('not json'), { q: '', token: '' });
  assert.deepEqual(worker.readRequest('{"q":5,"token":{}}'), { q: '', token: '' });
});

const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });

test('callClaude: request shape (Haiku, thinking off, JSON schema, no sampling fields) and a good answer', async (t) => {
  let sent;
  t.mock.method(globalThis, 'fetch', async (url, init) => {
    sent = { url, init, body: JSON.parse(init.body) };
    return new Response(JSON.stringify({
      stop_reason: 'end_turn', usage: { input_tokens: 3000, output_tokens: 90, cache_read_input_tokens: 2900 },
      content: [{ type: 'text', text: JSON.stringify(answer({ filters: [{ field: 'organism', values: ['Influenza A virus'], exclude: false }] })) }],
    }));
  });
  const r = await worker.callClaude('key', 'system', 'user');
  assert.equal(r.outcome, 'ok');
  assert.equal(r.answer.filters[0].field, 'organism');
  assert.deepEqual(r.usage, { in: 3000, out: 90, cacheRead: 2900, cacheWrite: undefined });
  assert.equal(sent.init.headers['x-api-key'], 'key');
  assert.equal(sent.init.headers['anthropic-version'], '2026-10-21');
  assert.equal(sent.body.model, ASK_MODEL);
  assert.deepEqual(sent.body.thinking, { type: 'disabled' });
  assert.equal(sent.body.output_config.format.type, 'json_schema');
  assert.equal(sent.body.messages[0].content, 'user');
  for (const k of ['temperature', 'top_p', 'top_k']) assert.ok(!(k in sent.body));
});

test('callClaude: refusal, spend limit, overload, bad reply, network failure', async (t) => {
  const cases = [
    [reply(200, { stop_reason: 'refusal', content: [] }), 'refusal'],
    [reply(400, { type: 'error', error: { type: 'invalid_request_error', message: 'You have reached your specified workspace API usage limits' } }), 'claude_error'],
    [reply(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } }), 'claude_busy'],
    [reply(429, { type: 'error', error: { type: 'rate_limit_error', message: 'slow down' } }), 'claude_busy'],
    [reply(429, { type: 'error', error: { type: 'rate_limit_error', message: 'This request would exceed the rate limit you configured in workspace imicroseq of 0 input tokens per minute.' } }), 'claude_error'],
    [reply(200, { stop_reason: 'max_tokens', content: [{ type: 'text', text: '{"ok":' }] }), 'claude_bad_reply'],
    [async () => { throw new Error('offline'); }, 'claude_unreachable'],
  ];
  for (const [fake, outcome] of cases) {
    t.mock.method(globalThis, 'fetch', fake);
    const r = await worker.callClaude('key', 's', 'u');
    assert.equal(r.outcome, outcome);
    if (outcome === 'refusal') assert.equal(r.answer.reason, 'unclear');
    else assert.equal(r.answer, undefined);
    t.mock.restoreAll();
  }
});

test('human: Turnstile says yes or no; no token or a network failure is no', async (t) => {
  let form;
  t.mock.method(globalThis, 'fetch', async (url, init) => { form = init.body; return new Response('{"success":true}'); });
  assert.equal(await worker.human('tok', '1.2.3.4', 'secret'), true);
  assert.deepEqual([form.get('secret'), form.get('response'), form.get('remoteip')], ['secret', 'tok', '1.2.3.4']);
  t.mock.method(globalThis, 'fetch', reply(200, { success: false, 'error-codes': ['timeout-or-duplicate'] }));
  assert.equal(await worker.human('tok', null, 'secret'), false);
  t.mock.method(globalThis, 'fetch', async () => { throw new Error('offline'); });
  assert.equal(await worker.human('tok', null, 'secret'), false);
  assert.equal(await worker.human('', null, 'secret'), false);
});

// ─── Page ────────────────────────────────────────────────────────────────────

test('norm and vocabFrom: plain words; null spellings collected, not offered as values', () => {
  assert.equal(norm('Banff  WWTP! [ENVO:1]'), 'banff wwtp');
  assert.equal(norm('Montréal'), 'montreal');
  assert.deepEqual(V.vocab.environmental_material.map((v) => v.label), ['Wastewater', 'Primary sludge', 'Surface water']);
  assert.ok(V.nulls.includes('__missing__') && V.nulls.includes('Not Applicable [GENEPIO:0001619]'));
});

test('matchValues: same text (every spelling), then containing the word, then contained in it', () => {
  const sites = V.vocab.geo_loc_name_site;
  assert.deepEqual(matchValues(sites, 'banff wwtp').map((v) => v.key), ['Banff WWTP', 'BANFF WWTP']);
  assert.deepEqual(matchValues(sites, 'Banff').map((v) => v.key), ['Banff WWTP', 'BANFF WWTP']);
  assert.deepEqual(matchValues(sites, 'Toronto').map((v) => v.key), ['Humber WWTP: City of Toronto WWTP']);
  assert.deepEqual(matchValues(V.vocab.environmental_material, 'raw wastewater').map((v) => v.label), ['Wastewater']);
  assert.deepEqual(matchValues(V.vocab.gene_symbol_1, 'N gene region'), [], 'short values only match exactly');
  assert.deepEqual(matchValues(sites, 'Banf'), [], 'whole words only');
});

test('resolve: Banff site in Alberta -> chips with every stored spelling', () => {
  const { chips, misses } = resolve(answer({ filters: [
    { field: 'organism', values: ['Severe acute respiratory syndrome coronavirus 2'], exclude: false },
    { field: 'geo_loc_name_state_province_territory', values: ['Alberta'], exclude: false },
    { field: 'geo_loc_name_site', values: ['Banff'], exclude: false },
  ] }), V);
  assert.deepEqual(misses, []);
  assert.deepEqual(chips.map((c) => c.text), ['Organism: Severe acute respiratory syndrome coronavirus 2', 'Province/Territory: Alberta', 'Site: Banff WWTP']);
  assert.deepEqual(chips[2].keys, ['Banff WWTP', 'BANFF WWTP']);
});

test('resolve: soil is a miss, with the materials the portal has as suggestions', () => {
  const { chips, misses } = resolve(answer({ filters: [{ field: 'environmental_material', values: ['soil'], exclude: false }] }), V);
  assert.deepEqual(chips, []);
  assert.deepEqual(misses, [{ field: 'environmental_material', word: 'soil' }]);
  assert.equal(missText(misses[0]), 'No environmental material matching “soil”.');
  assert.deepEqual(suggestions(V.vocab, misses[0]).map((s) => s.label), ['Wastewater', 'Primary sludge', 'Surface water']);
  assert.equal(chipFor(V.vocab, 'environmental_material', 'Primary sludge').text, 'Environmental material: Primary sludge');
});

test('resolve: a value found in another field; exclude; flu as two values; repeats dropped', () => {
  const { chips } = resolve(answer({ filters: [
    { field: 'environmental_material', values: ['Long-term care facility'], exclude: false },
    { field: 'geo_loc_name_state_province_territory', values: ['Ontario'], exclude: true },
    { field: 'organism', values: ['Influenza', 'Influenza A virus'], exclude: false },
  ] }), V);
  assert.deepEqual(chips.map((c) => c.text), [
    'Environmental site: Long-term care facility', 'Province/Territory: not Ontario', 'Organism: Influenza A virus', 'Organism: Influenza B virus',
  ]);
  assert.deepEqual(chips[1].keys, ['Ontario [GAZ:00002563]', 'Ontario']);
});

test('resolve: has, dates (inclusive end), population; bad dates ignored', () => {
  const { chips } = resolve(answer({
    has: [{ field: 'ph_measurement_value', missing: false }], date_from: '2024-01-01', date_to: '2024-12-31', population_min: 100000,
  }), V);
  assert.deepEqual(chips.map((c) => c.text), ['pH: has data', 'Collected 2024-01-01 to 2024-12-31', 'Catchment population at least 100,000']);
  assert.deepEqual([chips[1].min, chips[1].max], [Date.UTC(2024, 0, 1), Date.UTC(2025, 0, 1)]);
  assert.deepEqual([chips[2].field, chips[2].min, chips[2].max], [ASK_POPULATION_FIELD, 100000, null]);
  assert.deepEqual(resolve(answer({ date_from: 'last year', date_to: '2024-13-45' }), V).chips, []);
});

test('buildSqon: values of a field are any-of, the rest all-of, IDs any-of', () => {
  const { chips } = resolve(answer({
    filters: [
      { field: 'organism', values: ['Influenza'], exclude: false },
      { field: 'geo_loc_name_state_province_territory', values: ['Ontario'], exclude: true },
    ],
    has: [{ field: 'ph_measurement_value', missing: false }],
    date_from: '2024-01-01',
  }), V);
  chips.push({ kind: 'id', field: 'library_id', keys: ['1706'] }, { kind: 'id', field: 'sampling_site_id', keys: ['PTBO_WWTF'] });
  const sqon = buildSqon(chips);
  const pv = (f, value) => ({ op: 'in', content: { fieldName: `data.${f}`, value } });
  assert.deepEqual(sqon, { op: 'and', content: [
    pv('organism', ['Influenza A virus [NCBITaxon:11320]', 'Influenza B virus [NCBITaxon:11520]']),
    { op: 'not', content: [pv('geo_loc_name_state_province_territory', ['Ontario [GAZ:00002563]', 'Ontario'])] },
    { op: 'not', content: [pv('ph_measurement_value', V.nulls)] },
    { op: '>=', content: { fieldName: `data.${DATE_FIELD}`, value: Date.UTC(2024, 0, 1) } },
    { op: 'or', content: [pv('library_id', ['1706']), pv('sampling_site_id', ['PTBO_WWTF'])] },
  ] });
  assert.equal(buildSqon([]), null);
});

test('idQuery and idChips: one filtered block per ID field; matches become chips, the rest misses', () => {
  const { query, variables } = idQuery(['srr18680446']);
  assert.match(query, /insdc_sequence_read_accession: aggregations\(filters: \$insdc_sequence_read_accession, aggregations_filter_themselves: true\)/);
  assert.deepEqual(variables.library_id.content[0].content.value, ['srr18680446', 'SRR18680446']);
  const { chips, misses } = idChips({ insdc_sequence_read_accession: { data__insdc_sequence_read_accession: { buckets: [b('SRR18680446')] } } }, ['srr18680446', 'nope']);
  assert.deepEqual(chips.map((c) => c.text), ['Sequence read accession: SRR18680446']);
  assert.deepEqual(misses, [{ field: 'id', word: 'nope' }]);
});

test('suggestions for names: names sharing a word with the miss, largest first', () => {
  assert.deepEqual(suggestions(V.vocab, { field: 'geo_loc_name_site', word: 'Highland plant' }).map((s) => s.label), ['Highland Creek Treatment Plant: Highland Creek Treatment Plant']);
  assert.deepEqual(suggestions(V.vocab, { field: 'geo_loc_name_site', word: 'zz' }), []);
});

test('study ID (top-level organization field): matched, chip, bare field name in the SQON', () => {
  const { chips, misses } = resolve(answer({ filters: [{ field: 'organization', values: ['phac-nwmp'], exclude: false }] }), V);
  assert.deepEqual(misses, []);
  assert.deepEqual(chips.map((c) => c.text), ['Study ID: PHAC-NWMP']);
  assert.deepEqual(buildSqon(chips), { op: 'and', content: [{ op: 'in', content: { fieldName: 'organization', value: ['PHAC-NWMP'] } }] });
  assert.deepEqual(resolve(answer({ filters: [{ field: 'organization', values: ['PHAC'], exclude: false }] }), V).chips.map((c) => c.text), ['Study ID: PHAC-NWMP']);
});

test('download request: filter and token read from the form; anything else refused', () => {
  const sqon = { op: 'and', content: [{ op: 'in', content: { fieldName: 'organization', value: ['PHAC-NWMP'] } }] };
  const form = (o) => new URLSearchParams(o).toString();
  assert.deepEqual(worker.readDownload(form({ sqon: JSON.stringify(sqon), token: 'tok' })), { sqon, token: 'tok' });
  assert.equal(worker.readDownload(form({ sqon: 'not json', token: 'tok' })).sqon, null);
  assert.equal(worker.readDownload(form({ sqon: '{"content":[]}' })).sqon, null, 'no op');
  assert.equal(worker.readDownload(form({ sqon: '"text"' })).sqon, null);
  assert.equal(worker.readDownload(form({ sqon: JSON.stringify(sqon), token: 'x'.repeat(2049) })).token, '');
  assert.deepEqual(worker.readDownload(''), { sqon: null, token: '' });
});

test('download parameters: one TSV, study ID first, then every portal column with its display name', () => {
  const sqon = { op: 'and', content: [] };
  const columns = [
    { fieldName: 'data.specimen_collector_sample_id', accessor: 'data.specimen_collector_sample_id', displayName: 'specimen collector sample ID', jsonPath: '$.data.specimen_collector_sample_id', isArray: false },
    { fieldName: 'data.organism', accessor: 'data.organism', displayName: 'organism', jsonPath: '$.data.organism', isArray: false },
  ];
  const p = worker.downloadParams(sqon, columns, 'x.tsv');
  assert.equal(p.files.length, 1);
  assert.deepEqual([p.files[0].fileName, p.files[0].fileType, p.files[0].index, p.files[0].sqon], ['x.tsv', 'tsv', 'analysis', sqon]);
  assert.deepEqual(p.files[0].columns.map((c) => [c.field, c.Header, c.show]), [
    ['organization', 'study ID', true], ['data.specimen_collector_sample_id', 'specimen collector sample ID', true], ['data.organism', 'organism', true],
  ]);
  assert.ok(!('maxRows' in p.files[0]), 'no row limit');
});
