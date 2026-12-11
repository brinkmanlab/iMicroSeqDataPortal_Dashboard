import test from 'node:test';
import assert from 'node:assert/strict';
import {
  loess, withTrend, parseSpan, siteSeries, statSeries, hasRatio, rangeStart, pickOrganism, resolve, viralSpec, label, dateFilter,
  day, dateWindow, dayText, compareHref, compareDefaults, choose, ALL,
} from '../public/js/viral.js';
import { parseRecord, makeQa, makeStore, addRecord, buildOutput, uniqueId, round, reason } from '../scripts/build-viral-loads.mjs';
import { meanSem } from '../public/js/rules.js';
import { SARS2, PMMOV, VIRAL_UNIT } from '../public/js/config.js';
import { toCsv, formatTooltip, LINK_LINE } from '../public/js/charts.js';

// ─── Old implementation (git show 3bf8ef1:public/app.js), copied verbatim minus logging ──
const OLD_SPAN = 0.2;
const OLD_DEGREE = 2;
function oldSolve3(M, v) {
  const a = M[0][0], b = M[0][1], c = M[0][2];
  const d = M[1][0], e = M[1][1], f = M[1][2];
  const g = M[2][0], h = M[2][1], i = M[2][2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  const v0 = v[0], v1 = v[1], v2 = v[2];
  return [
    (v0 * (e * i - f * h) - b * (v1 * i - v2 * f) + c * (v1 * h - v2 * e)) / det,
    (a * (v1 * i - v2 * f) - v0 * (d * i - f * g) + c * (v2 * d - v1 * g)) / det,
    (a * (e * v2 - v1 * h) - b * (d * v2 - v1 * g) + v0 * (d * h - e * g)) / det
  ];
}
function oldLoessSmoothAt(x, y, i, span, degree) {
  const n = x.length;
  if (n === 0 || !Number.isFinite(y[i])) return y[i];
  const minPts = degree + 1;
  const q = Math.max(minPts, Math.min(n, Math.round(span * n)));
  if (n < minPts) return y[i];
  const distIdx = [];
  for (let j = 0; j < n; j++) {
    distIdx.push({ j, d: Math.abs(x[j] - x[i]) });
  }
  distIdx.sort((a, b) => a.d - b.d || a.j - b.j);
  const neighbors = [];
  for (let k = 0; k < q && k < distIdx.length; k++) neighbors.push(distIdx[k].j);
  let lambda = 0;
  for (const j of neighbors) lambda = Math.max(lambda, Math.abs(x[j] - x[i]));
  if (lambda === 0) {
    let s = 0;
    for (const j of neighbors) s += y[j];
    return s / neighbors.length;
  }
  const p = degree + 1;
  const A = Array.from({ length: p }, () => Array(p).fill(0));
  const b = Array(p).fill(0);
  for (const j of neighbors) {
    const u = Math.abs(x[j] - x[i]) / lambda;
    const wj = u >= 1 ? 0 : (1 - u ** 3) ** 3;
    if (wj === 0) continue;
    const t = x[j] - x[i];
    const tp = new Array(p);
    tp[0] = 1;
    for (let k = 1; k < p; k++) tp[k] = tp[k - 1] * t;
    for (let k = 0; k < p; k++) {
      b[k] += wj * tp[k] * y[j];
      for (let l = 0; l < p; l++) A[k][l] += wj * tp[k] * tp[l];
    }
  }
  const beta = oldSolve3(A, b);
  if (beta == null) {
    let sum = 0;
    let sw = 0;
    for (const j of neighbors) {
      const u = Math.abs(x[j] - x[i]) / lambda;
      const wj = u >= 1 ? 0 : (1 - u ** 3) ** 3;
      sum += wj * y[j];
      sw += wj;
    }
    return sw > 0 ? sum / sw : y[i];
  }
  return beta[0];
}
function oldAddSmoothingTrend(data) {
  if (!data || data.length === 0) return data;
  const byUnit = {};
  for (const d of data) {
    const u = d.measurementUnit;
    if (!byUnit[u]) byUnit[u] = [];
    byUnit[u].push({ ...d });
  }
  const out = [];
  for (const unit of Object.keys(byUnit)) {
    const arr = byUnit[unit].sort((a, b) => String(a.date).localeCompare(String(b.date)));
    const n = arr.length;
    const xNum = arr.map((d) => {
      const t = Date.parse(String(d.date));
      return Number.isFinite(t) ? t : NaN;
    });
    const useIndex = xNum.some((v) => !Number.isFinite(v));
    const x = useIndex ? arr.map((_, idx) => idx) : xNum;
    const y = arr.map((d) => d.value);
    for (let i = 0; i < n; i++) {
      const valueSmooth = oldLoessSmoothAt(x, y, i, OLD_SPAN, OLD_DEGREE);
      out.push({ ...arr[i], valueSmooth: Number.isFinite(valueSmooth) ? valueSmooth : arr[i].value, lineType: 'Trend' });
    }
  }
  return out;
}
const oldKey = (d) => String(d.date) + '␞' + d.measurementUnit;
function oldMergeLoessFromFullSeries(displayRows, fullRowsForLoess) {
  if (!displayRows || displayRows.length === 0) return displayRows;
  if (!fullRowsForLoess || fullRowsForLoess.length === 0) return oldAddSmoothingTrend(displayRows);
  const smoothedFull = oldAddSmoothingTrend(fullRowsForLoess);
  const map = Object.create(null);
  for (const r of smoothedFull) map[oldKey(r)] = r.valueSmooth;
  return displayRows.map((r) => ({ ...r, valueSmooth: map[oldKey(r)] ?? r.value, lineType: 'Trend' }));
}

// Deterministic series: irregular dates (gaps, bursts), noisy seasonal values, some zeros and ties.
function sample(n, seed = 42) {
  let s = seed;
  const rnd = () => ((s = (s * 1664525 + 1013904223) % 4294967296) / 4294967296);
  const rows = [];
  let t = Date.UTC(2021, 0, 3);
  for (let i = 0; i < n; i++) {
    t += 86400000 * (1 + Math.floor(rnd() * (rnd() < 0.1 ? 30 : 6)));
    const base = 50 + 40 * Math.sin(i / 15);
    const value = rnd() < 0.05 ? 0 : i % 17 === 0 ? 12 : Math.max(0, base + (rnd() - 0.5) * 30);
    rows.push({ date: new Date(t).toISOString().slice(0, 10), measurementUnit: 'u', value });
  }
  return rows;
}

// The new trend is the old one clamped at 0 (loads can't be negative).
const clamp0 = (rows) => rows.map((r) => Math.max(0, r.valueSmooth));

test('LOESS matches the old implementation exactly (clamped at 0)', () => {
  for (const n of [0, 1, 2, 3, 4, 7, 25, 120, 400]) {
    const rows = sample(n, 7 + n);
    const old = oldAddSmoothingTrend(rows) ?? [];
    const neu = withTrend(rows);
    assert.deepEqual(neu.map((r) => r.valueSmooth), clamp0(old), `n=${n}`);
  }
});

test('full-series LOESS matches the old merge, windowed LOESS matches old on the window', () => {
  const full = sample(300, 3);
  const win = full.slice(180, 260);
  assert.deepEqual(withTrend(win, full).map((r) => r.valueSmooth), clamp0(oldMergeLoessFromFullSeries(win, full)));
  assert.deepEqual(withTrend(win).map((r) => r.valueSmooth), clamp0(oldAddSmoothingTrend(win)));
});

test('trend never goes below zero', () => {
  // Weekly Influenza A, Winnipeg South End, Nov 2025 - Oct 2026: the raw fit dips to about -1 at the start.
  const v = [1.7, 2.6, 3.6, 12.7, 26.1, 34.2, 44, 44, 25.6, 8.6, 4.3, 3.3, 1.8, 1.1, 0.8, 0.8, 0.8, 1, 0.7, 1, 0, 0.3, 0.2, 0.4, 0.2, 0.6,
    0.2, 0.2, 0, 0.2, 0, 0, 0.5, 0, 0, 0.2, 0, 0, 0.1, 0, 0, 0, 0, 0.2, 0, 0.6, 0.6, 0.8, 0.7, 1.1, 3.4, 2.7];
  const rows = v.map((value, i) => ({ date: new Date(Date.UTC(2025, 10, 2 + 7 * i)).toISOString().slice(0, 10), value }));
  assert.ok(Math.min(...loess(rows.map((r) => Date.parse(r.date)), v)) < 0, 'raw fit should undershoot');
  assert.ok(withTrend(rows).every((r) => r.valueSmooth >= 0));
});

test('loess on raw arrays, including the lambda = 0 fallback', () => {
  assert.deepEqual(loess([5, 5, 5], [1, 2, 3]), [2, 2, 2]);
  const x = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  const y = x.map((v) => 2 * v * v - v + 1); // a quadratic is fitted exactly
  loess(x, y, 0.5).forEach((v, i) => assert.ok(Math.abs(v - y[i]) < 1e-6));
});

// ─── Series helpers ─────────────────────────────────────────────────────────

const siteFile = {
  [SARS2]: {
    N1: { 'copies/L': { d: ['2024-01-01', '2024-01-08'], v: [[1, 3], [5]], r: [[0.1], []] } },
    N2: { 'copies/L': { d: ['2024-01-01', '2024-01-15'], v: [[2], [4, 6]] } },
  },
  [PMMOV]: { '(blank)': { 'copies/L': { d: ['2024-01-01'], v: [[100]] } } },
};

test('siteSeries pools genes for All, and returns mean ± SEM per date', () => {
  const rows = siteSeries(siteFile, SARS2, 'All', 'copies/L', false);
  assert.deepEqual(rows.map((r) => r.date), ['2024-01-01', '2024-01-08', '2024-01-15']);
  assert.equal(rows[0].value, 2);
  assert.equal(rows[0].n, 3);
  assert.equal(rows[0].sem, 1 / Math.sqrt(3));
  assert.equal(rows[0].valuesList, '1, 3, 2');
  assert.equal(rows[1].sem, 0);
  const one = siteSeries(siteFile, SARS2, 'N1', 'copies/L', false);
  assert.deepEqual(one.map((r) => r.value), [2, 5]);
  const norm = siteSeries(siteFile, SARS2, 'All', 'copies/L', true);
  assert.deepEqual(norm.map((r) => [r.date, r.value]), [['2024-01-01', 0.1]]);
});

test('statSeries merges [n,sum,sumsq] across genes and matches pooled raw values', () => {
  const statFile = {
    [SARS2]: {
      N1: { 'copies/L': { d: ['2024-01-01', '2024-01-08'], v: [[2, 4, 10], [1, 5, 25]], r: [[1, 0.1, 0.01], 0] } },
      N2: { 'copies/L': { d: ['2024-01-01', '2024-01-15'], v: [[1, 2, 4], [2, 10, 52]] } },
    },
  };
  const a = statSeries(statFile, SARS2, 'All', 'copies/L', false);
  const b = siteSeries(siteFile, SARS2, 'All', 'copies/L', false);
  assert.deepEqual(a.map((r) => r.n), b.map((r) => r.n));
  a.forEach((r, i) => {
    assert.ok(Math.abs(r.value - b[i].value) < 1e-12);
    assert.ok(Math.abs(r.sem - b[i].sem) < 1e-12);
  });
  assert.deepEqual(statSeries(statFile, SARS2, 'All', 'copies/L', true).map((r) => r.date), ['2024-01-01']);
  assert.ok(hasRatio(statFile, SARS2, 'All', 'copies/L'));
  assert.ok(!hasRatio(statFile, SARS2, 'N2', 'copies/L'));
});

test('rangeStart, pickOrganism, label', () => {
  const dates = ['2023-01-01', '2023-06-01', '2023-12-31', '2024-03-01', '2024-06-15'];
  assert.equal(rangeStart(dates, 12), '2023-12-31');
  assert.equal(rangeStart(dates, 3), '2024-06-15');
  assert.equal(rangeStart(dates, 0), '2023-01-01');
  assert.equal(pickOrganism(['A', 'Influenza A virus', SARS2], null), 'Influenza A virus');
  assert.equal(pickOrganism(['A', SARS2], 'nope'), SARS2);
  assert.equal(pickOrganism(['B', 'A'], null), 'B');
  assert.equal(pickOrganism(['B', 'A'], 'A'), 'A');
  assert.equal(label('(blank)'), 'Not Provided');
});

// ─── Build: record parsing and output shape ─────────────────────────────────

const rec = (o) => ({
  geo_loc_name_state_province_territory: 'Ontario [GAZ:00002563]', geo_loc_name_city: 'Peterborough',
  geo_loc_name_site: 'Site A', sample_collection_start_date: '2024-01-01', ...o,
});

test('parseRecord: organism, value rules, PMMoV ratio in the same unit only', () => {
  assert.equal(parseRecord(rec({ sample_collection_start_date: null })), null);
  const r = parseRecord(rec({
    target_taxonomic_name_1: '', gene_symbol_1: 'N1', diagnostic_measurement_value_1: '10', diagnostic_measurement_unit_1: 'gc/mL [X:1]',
    target_taxonomic_name_2: `${PMMOV} [NCBITaxon:12239]`, gene_symbol_2: null, diagnostic_measurement_value_2: '1000', diagnostic_measurement_unit_2: 'gc/mL',
    target_taxonomic_name_3: 'Influenza A virus', gene_symbol_3: 'M', diagnostic_measurement_value_3: '5', diagnostic_measurement_unit_3: 'gc/L',
  }));
  assert.equal(r.province, 'Ontario');
  assert.deepEqual(r.targets.map((t) => [t.organism, t.gene, t.unit, t.value, t.ratio]), [
    [SARS2, 'N1', 'gc/mL', 10, 0.01],
    [PMMOV, '(blank)', 'gc/mL', 1000, null],
    ['Influenza A virus', 'M', 'gc/L', 5, null],
  ]);
  const capped = parseRecord(rec({ gene_symbol_1: 'N1', diagnostic_measurement_value_1: '2500', diagnostic_measurement_unit_1: 'u' }));
  assert.equal(capped.targets.length, 0);
  const zeroPm = parseRecord(rec({
    target_taxonomic_name_1: SARS2, diagnostic_measurement_value_1: '3', diagnostic_measurement_unit_1: 'u',
    target_taxonomic_name_2: PMMOV, diagnostic_measurement_value_2: '0', diagnostic_measurement_unit_2: 'u',
  }));
  assert.equal(zeroPm.targets[0].ratio, null);
  // Empty and null-term genes are one "(blank)" option (was two "Not Provided" in the menu).
  const nulls = parseRecord(rec({
    target_taxonomic_name_1: 'Influenza A virus', gene_symbol_1: 'Not Provided [GENEPIO:0001668]', diagnostic_measurement_value_1: '1', diagnostic_measurement_unit_1: 'u',
    target_taxonomic_name_2: 'Influenza A virus', gene_symbol_2: '', diagnostic_measurement_value_2: '2', diagnostic_measurement_unit_2: 'u',
  }));
  assert.deepEqual(nulls.targets.map((t) => t.gene), ['(blank)', '(blank)']);
});

test('parseRecord counts data quality issues', () => {
  const qa = makeQa();
  parseRecord(rec({ sample_collection_start_date: '' }), qa);
  parseRecord(rec({
    target_taxonomic_name_1: SARS2, diagnostic_measurement_value_1: '2500', diagnostic_measurement_unit_1: 'u',
    target_taxonomic_name_2: SARS2, diagnostic_measurement_value_2: '<LOD', diagnostic_measurement_unit_2: 'u',
    target_taxonomic_name_3: SARS2, diagnostic_measurement_value_3: 'Not Provided [GENEPIO:0001668]', diagnostic_measurement_unit_3: 'u',
  }), qa);
  parseRecord(rec({ target_taxonomic_name_1: PMMOV, diagnostic_measurement_value_1: '7', diagnostic_measurement_unit_1: 'u [X:1]' }), qa);
  assert.deepEqual(qa, { noDate: 1, plotted: 1, missing: 1, text: 1, capped: 1, textValues: { '<LOD': 1 }, units: { u: 1 } });
  const { files } = buildOutput(makeStore(), { generatedAt: 'now', records: 3, qa });
  assert.deepEqual(files.get('meta.json').qa.textValues, [['<LOD', 1]]);
});

test('uniqueId and round', () => {
  const used = new Set();
  assert.deepEqual([uniqueId('a', used), uniqueId('a', used), uniqueId('a', used)], ['a', 'a-2', 'a-3']);
  assert.equal(round(1.5313266217708588), 1.531);
  assert.equal(round(0), 0);
  assert.equal(round(123456), 123500);
});

test('buildOutput: tree, lookup, unique ids, rollups equal site values', () => {
  const store = makeStore();
  const t = (v, pm) => ({
    target_taxonomic_name_1: SARS2, gene_symbol_1: 'N1', diagnostic_measurement_value_1: String(v), diagnostic_measurement_unit_1: 'u',
    ...(pm ? { target_taxonomic_name_2: PMMOV, diagnostic_measurement_value_2: String(pm), diagnostic_measurement_unit_2: 'u' } : {}),
  });
  addRecord(store, parseRecord(rec({ ...t(1, 10) })));
  addRecord(store, parseRecord(rec({ ...t(3) })));
  addRecord(store, parseRecord(rec({ geo_loc_name_site: 'Site A', geo_loc_name_city: 'Other', ...t(5) })));
  addRecord(store, parseRecord(rec({ geo_loc_name_site: 'Site B', ...t(7), sample_collection_start_date: '2024-01-02' })));
  addRecord(store, parseRecord(rec({ geo_loc_name_site: 'Nothing', diagnostic_measurement_value_1: 'n/a', gene_symbol_1: 'x' })));
  const { files, index } = buildOutput(store, { generatedAt: 'now', records: 5 });

  const on = index.p[0];
  assert.equal(on.n, 'Ontario');
  assert.deepEqual(on.c.map((c) => c.n), ['Other', 'Peterborough']);
  assert.deepEqual(on.c[1].s.map((s) => s.n), ['Site A', 'Site B']); // "Nothing" has no plottable values
  const ids = on.c.flatMap((c) => c.s.map((s) => s.id));
  assert.equal(new Set(ids).size, ids.length);
  assert.deepEqual(index.lookup['Site A'], ['Ontario', 'Peterborough']); // the larger of the two "Site A"s
  assert.deepEqual(on.t, { [SARS2]: { N1: ['u'] }, [PMMOV]: { '(blank)': ['u'] } });

  const siteA = files.get(`site/${on.c[1].s[0].id}.json`);
  assert.deepEqual(siteA[SARS2].N1.u, { d: ['2024-01-01'], v: [[1, 3]], r: [[0.1, 0.3]] }); // 3: PMMoV from the other record
  const prov = files.get(`province/${on.id}.json`);
  assert.deepEqual(prov[SARS2].N1.u.d, ['2024-01-01', '2024-01-02']);
  assert.deepEqual(prov[SARS2].N1.u.v[0], [3, 9, 35]);
  assert.deepEqual(prov[SARS2].N1.u.r, [[2, 0.4, 0.1], 0]);
  assert.equal(meanSem(prov[SARS2].N1.u.v[0]).mean, 3);
  assert.ok(files.has(`city/${on.c[1].id}.json`));
  assert.ok(files.has('index.json'));
  assert.deepEqual(files.get('meta.json'), { generatedAt: 'now', records: 5 });

  const r = resolve(index, { province: null, site: 'Site B' });
  assert.equal(r.sel.city, 'All');
  assert.equal(r.sel.siteName, 'Site B');
  assert.equal(r.file, `site/${on.c[1].s[1].id}`);
  assert.ok(r.single);
  const all = resolve(index, {}, Date.parse('2024-06-01'));
  assert.equal(all.file, `province/${on.id}`);
  assert.equal(all.sel.organism, SARS2);
  assert.equal(all.sel.gene, 'N1'); // only one gene: no "All"
  // Same site name in two cities is labelled with its city when listed together.
  assert.ok(all.opts.site.some((o) => o.text === 'Site A (Other)'));
  // No data for over ACTIVE_DAYS: "(historic)". Site A's data ends 2024-01-01, Site B's 2024-01-02.
  assert.deepEqual(on.c[1].s.map((s) => s.last), ['2024-01-01', '2024-01-02']);
  const texts = (now, idx = index) => resolve(idx, {}, Date.parse(now)).opts.site.map((o) => o.text);
  assert.deepEqual(texts('2024-12-31'), ['Site A (Other)', 'Site A (Peterborough)', 'Site B']);
  assert.deepEqual(texts('2025-01-01'), ['Site A (Other) (historic)', 'Site A (Peterborough) (historic)', 'Site B']);
  assert.deepEqual(texts('2025-01-02'), ['Site A (Other) (historic)', 'Site A (Peterborough) (historic)', 'Site B (historic)']);
  // An index.json from before the build wrote "last": no labels.
  const noLast = JSON.parse(JSON.stringify(index, (k, v) => (k === 'last' ? undefined : v)));
  assert.ok(texts('2030-01-01', noLast).every((t) => !t.includes('historic')));
  // "Not Applicable" is never offered as a province, even when it sorts first.
  const na = resolve({ ...index, p: [{ ...on, n: 'Not Applicable' }, ...index.p] }, { province: 'Not Applicable' });
  assert.ok(!na.opts.province.includes('Not Applicable'));
  assert.equal(na.sel.province, 'Ontario');
  // Portal link place: the site's own city even when the city menu says All.
  assert.deepEqual(r.place, { province: 'Ontario', city: on.c[1].n, site: 'Site B' });
  assert.deepEqual(all.place, { province: 'Ontario', city: null, site: null });
});

// Ontario: Guelph (Lab: C/g, Plant: copies/ml) and Sarnia (East, West: C/L); SARS-CoV-2 gene N1, plus N2 at Lab.
const ML = VIRAL_UNIT;
const unitSite = (n, t) => ({ n, id: n, last: '2024-01-01', t: { [SARS2]: t } });
const unitIdx = { p: [{ n: 'Ontario', id: 'on', t: { [SARS2]: { N1: ['C/g', 'C/L', ML], N2: ['C/g'] } }, c: [
  { n: 'Guelph', id: 'g', t: { [SARS2]: { N1: ['C/g', ML], N2: ['C/g'] } },
    s: [unitSite('Lab', { N1: ['C/g'], N2: ['C/g'] }), unitSite('Plant', { N1: [ML] })] },
  { n: 'Sarnia', id: 's', t: { [SARS2]: { N1: ['C/L'] } }, s: [unitSite('East', { N1: ['C/L'] }), unitSite('West', { N1: ['C/L'] })] },
] }], lookup: {} };

test('resolve: unit kept if there, else copies/ml for City or Site All, else null (update takes the most dates)', () => {
  const idx = unitIdx;
  const unit = (want) => resolve(idx, want).sel.unit;
  assert.equal(unit({}), ML); // City All: copies/ml, not the alphabetically first C/g
  assert.equal(unit({ unit: 'C/L' }), 'C/L'); // a unit the viewer chose stays while All has it
  assert.equal(unit({ unit: 'count' }), ML);
  assert.equal(unit({ city: 'Guelph', unit: 'C/L' }), ML); // Site All in a city: copies/ml too
  assert.equal(unit({ city: 'Sarnia' }), null); // Site All without copies/ml: the most dates
  assert.equal(unit({ city: 'Guelph', site: 'Lab', gene: 'N1', unit: 'C/g' }), 'C/g');
  assert.equal(unit({ city: 'Guelph', site: 'Lab', gene: 'N1', unit: ML }), null); // one site without that unit: the most dates
  assert.equal(unit({ city: 'Guelph', site: 'Plant' }), null); // one site, no unit asked: the most dates
  // The unit never hides a place: Lab (C/g only) is listed while copies/ml is chosen.
  assert.deepEqual(resolve(idx, { city: 'Guelph', unit: ML }).opts.site.map((o) => o.value), ['Lab', 'Plant']);
  assert.deepEqual(resolve(idx, { unit: ML }).opts.city, ['Guelph', 'Sarnia']);
});

test('choose: landing on City or Site All resets what is below it to All, the unit to copies/ml; place changes reset the span', () => {
  const pick = (st, key, value) => {
    choose(unitIdx, st, key, value);
    return st;
  };
  const atLab = () => ({ province: 'Ontario', city: 'Guelph', site: 'Lab', organism: SARS2, gene: 'N2', unit: 'C/g', span: null });
  assert.deepEqual(pick(atLab(), 'city', ALL), { ...atLab(), city: ALL, site: ALL, gene: ALL, unit: ML });
  assert.deepEqual(pick(atLab(), 'site', ALL), { ...atLab(), site: ALL, gene: ALL, unit: ML });
  // Another city with several sites opens on Site All: reset too.
  assert.deepEqual(pick(atLab(), 'city', 'Sarnia'), { ...atLab(), city: 'Sarnia', gene: ALL, unit: ML });
  // One site: gene and unit stay (resolve keeps them if the site has them).
  assert.deepEqual(pick({ ...atLab(), site: ALL }, 'site', 'Lab'), atLab());
  // A unit picked while on All is the viewer's: only a place change resets it.
  const st = pick(atLab(), 'city', ALL);
  st.unit = 'C/L';
  assert.equal(resolve(unitIdx, st).sel.unit, 'C/L');
  // A new organism starts at Gene Target All, even where it has a gene of the same name; the unit is left alone.
  assert.deepEqual(pick(atLab(), 'organism', 'Flu'), { ...atLab(), organism: 'Flu', gene: ALL });
  // A place change drops the span (URL or typed), so the view's default applies: 0.2 one site, 0.1 combined.
  // Other changes keep it.
  assert.equal(pick({ ...atLab(), span: 0.5 }, 'site', 'Plant').span, null);
  assert.equal(pick({ ...atLab(), span: 0.5 }, 'city', ALL).span, null);
  assert.equal(pick({ ...atLab(), span: 0.5 }, 'unit', ML).span, 0.5);
  assert.equal(pick({ ...atLab(), span: 0.5 }, 'organism', 'Flu').span, 0.5);
});

test('PMMoV from its own record pairs by site, date, unit and organisation', () => {
  const store = makeStore();
  const lab = (org, o) => rec({ sample_collected_by_organisation_name: org, ...o });
  const sars = (v, o) => ({ target_taxonomic_name_1: SARS2, gene_symbol_1: 'N1', diagnostic_measurement_value_1: String(v), diagnostic_measurement_unit_1: 'u', ...o });
  const pm = (v, o) => ({ target_taxonomic_name_1: PMMOV, diagnostic_measurement_value_1: String(v), diagnostic_measurement_unit_1: 'u', ...o });
  addRecord(store, parseRecord(lab('Lab 1', pm(100))));
  addRecord(store, parseRecord(lab('Lab 1', pm(300))));
  addRecord(store, parseRecord(lab('Lab 1', sars(20))));          // 20 / mean(100, 300)
  addRecord(store, parseRecord(lab('Lab 2', sars(40))));          // other lab: no pair
  addRecord(store, parseRecord(lab('Lab 1', sars(50, { sample_collection_start_date: '2024-01-02' })))); // other date
  addRecord(store, parseRecord(lab('Lab 1', sars(60, { diagnostic_measurement_unit_1: 'other' }))));    // other unit
  const { files, index } = buildOutput(store, { generatedAt: 'now', records: 6 });
  const site = files.get(`site/${index.p[0].c[0].s[0].id}.json`);
  assert.deepEqual(site[SARS2].N1.u, { d: ['2024-01-01', '2024-01-02'], v: [[20, 40], [50]], r: [[0.1], []] });
  assert.equal(site[SARS2].N1.other.r, undefined);
  assert.equal(site[PMMOV]['(blank)'].u.r, undefined);
});

test('dateFilter: stored values for the place and target, that one day', () => {
  const keys = {
    assay: ['RT-PCR [OBI:1]'],
    province: new Map([['Ontario', ['Ontario [GAZ:1]']]]),
    city: new Map([['Toronto', ['Toronto', 'Toronto [GAZ:2]']]]),
    site: new Map(),
    organism: new Map([[SARS2, [SARS2, '__missing__']]]),
    gene: new Map([['N1', ['N1']]]),
    unit: new Map([['u', ['u [UO:1]']]]),
  };
  const place = { province: 'Ontario', city: 'Toronto', site: null };
  const f = dateFilter(keys, place, { organism: SARS2, gene: 'N1', unit: 'u' }, '2024-03-05');
  const [assay, prov, city, slots, from, to] = f.content;
  assert.deepEqual([assay, prov, city].map((c) => c.content.value), [['RT-PCR [OBI:1]'], ['Ontario [GAZ:1]'], ['Toronto', 'Toronto [GAZ:2]']]);
  // One of the 3 target slots matches organism, gene and unit together.
  assert.equal(slots.op, 'or');
  assert.deepEqual(slots.content[2].content.map((c) => [c.content.fieldName, c.content.value]), [
    ['data.target_taxonomic_name_3', [SARS2, '__missing__']], ['data.gene_symbol_3', ['N1']], ['data.diagnostic_measurement_unit_3', ['u [UO:1]']],
  ]);
  assert.deepEqual([from, to].map((c) => c.content.value), [Date.UTC(2024, 2, 5), Date.UTC(2024, 2, 6)]);
  // Gene "All": no gene condition.
  const all = dateFilter(keys, place, { organism: SARS2, gene: null, unit: 'u' }, '2024-03-05');
  assert.equal(all.content[3].content[0].content.length, 2);
  assert.equal(dateFilter(keys, { province: 'Ontario', city: null, site: 'Gone' }, { organism: SARS2, unit: 'u' }, '2024-03-05'), null);
  assert.equal(dateFilter(keys, place, { organism: 'Other virus', unit: 'u' }, '2024-03-05'), null);
});

test('day: real dates with a full year only', () => {
  assert.equal(day('2024-02-29'), '2024-02-29');
  for (const v of ['0002-01-01', '0202-01-01', '2023-02-29', '2024-13-01', '2024-1-01', 'abc', '', null, undefined]) {
    assert.equal(day(v), null, String(v));
  }
});

test('dateWindow: default last 12 months of data; chosen dates kept, not trimmed; no data in them: snapped', () => {
  const dates = ['2023-01-01', '2023-12-31', '2024-03-01', '2024-06-15'];
  assert.deepEqual(dateWindow(dates, null, null), { from: '2023-12-31', to: '2024-06-15', snapped: false });
  // A window after the data (e.g. kept from a site with newer data) snaps to the last 12 months of data.
  assert.deepEqual(dateWindow(dates, '2025-11-27', '2026-11-27'), { from: '2023-12-31', to: '2024-06-15', snapped: true });
  assert.deepEqual(dateWindow([], '2025-11-27', '2026-11-27'), { from: '2025-11-27', to: '2026-11-27', snapped: false });
  assert.deepEqual(dateWindow(dates, '2022-01-01', '2024-12-31'), { from: '2022-01-01', to: '2024-12-31', snapped: false });
  assert.deepEqual(dateWindow(dates, '2024-04-01', '2024-01-01'), { from: '2024-01-01', to: '2024-04-01', snapped: false });
  assert.equal(dateWindow(dates, '2023-02-01', '2023-12-01').snapped, true);
  assert.equal(dayText('2024-06-05'), 'Jun 5, 2024');
});

test('compareHref: Compare sites link keeps organism and chosen dates, not the gene; the site on screen first, then the usual sites', () => {
  const idx = { p: [
    { n: 'Alberta', c: [{ n: 'Edmonton', s: [{ id: 'eg', n: 'Edmonton Goldbar' }, { id: 'x', n: 'X' }] }] },
    { n: 'British Columbia', c: [{ n: 'Vancouver', s: [{ id: 'vi', n: 'Vancouver Iona Island' }] }] },
    { n: 'Not Applicable', c: [{ n: '', s: [{ id: 'mn', n: 'Montreal North' }] }] }, // never offered
  ] };
  const sites = (href) => new URLSearchParams(href.split('?')[1]).get('sites');
  assert.deepEqual(compareDefaults(idx.p.flatMap((p) => p.c.flatMap((c) => c.s))), ['vi', 'eg', 'mn']); // COMPARE_SITES order
  assert.equal(sites(compareHref(idx, { organism: 'Flu A', gene: 'All', site: 'x' }, {})), 'x,vi,eg');
  assert.equal(sites(compareHref(idx, { organism: 'Flu A', gene: 'All', site: 'eg' }, {})), 'eg,vi'); // not twice
  assert.equal(compareHref(idx, { organism: 'Flu A', gene: 'N1', site: 'All' }, { from: '2024-01-01', to: '2024-06-01' }),
    'compare.html?organism=Flu+A&from=2024-01-01&to=2024-06-01'); // Compare sites opens at Gene Target All
});

test('viralSpec: linear and symlog', () => {
  const rows = withTrend([{ date: '2024-01-01', value: 0, sem: 0, n: 1, errorLow: 0, errorHigh: 0 },
    { date: '2024-01-02', value: 0.5, sem: 0.1, n: 2, errorLow: 0.4, errorHigh: 0.6 }]);
  const lin = viralSpec(rows, { unit: 'u', yTitle: 'u', single: false });
  assert.equal(lin.layer.length, 4);
  assert.equal(lin.height, 560);
  assert.equal(viralSpec(rows, { unit: 'u', yTitle: 'u', height: 'container' }).height, 'container');
  assert.equal(lin.layer[0].encoding.x.scale, undefined);
  const fixed = viralSpec(rows, { unit: 'u', yTitle: 'u', from: '2023-12-01', to: '2024-02-01' });
  for (const l of fixed.layer) assert.deepEqual(l.encoding.x.scale.domain, [Date.UTC(2023, 11, 1), Date.UTC(2024, 1, 1)]);
  assert.equal(lin.layer[1].encoding.y.scale.zero, true);
  const log = viralSpec(rows, { unit: 'u', yTitle: 'u / PMMoV', log: true, single: true, norm: true });
  assert.deepEqual(log.layer[1].encoding.y.scale, { type: 'symlog', constant: 0.5, nice: true });
  assert.equal(log.layer[2].mark.color, '#878e9b');
  assert.deepEqual(log.layer[2].encoding.strokeDash.scale.range, [[1, 0]]);
});

test('formatTooltip: untitled line centred across the table, left out without a link', () => {
  const html = (v) => String(v).replace(/</g, '&lt;');
  assert.equal(formatTooltip({ Date: 'Jan 1', [LINK_LINE.title]: 'Click ↗' }, html),
    '<table><tr><td class="key">Date</td><td class="value">Jan 1</td></tr><tr><td class="tip-line" colspan="2">Click ↗</td></tr></table>');
  assert.equal(formatTooltip({ '<b>': 1, [LINK_LINE.title]: '–', Skip: undefined }, html), '<table><tr><td class="key">&lt;b></td><td class="value">1</td></tr></table>');
  assert.equal(formatTooltip('plain', html), 'plain');
});

test('toCsv quotes commas and quotes, and defuses formula-like text', () => {
  const cols = [{ key: 'a', label: 'Name' }, { key: 'n', label: 'Samples' }];
  const csv = toCsv(cols, [{ a: 'Lab A, "North"', n: 5 }, { a: '=SUM(1)', n: -2 }, { a: '-0.5', n: null }]);
  assert.equal(csv, 'Name,Samples\r\n"Lab A, ""North""",5\r\n\'=SUM(1),-2\r\n-0.5,');
});

test('parseSpan clamps to the allowed range and rejects non-numbers', () => {
  assert.equal(parseSpan('0.5'), 0.5);
  assert.equal(parseSpan('3'), 1);
  assert.equal(parseSpan('0'), 0.05);
  assert.equal(parseSpan(''), null);
  assert.equal(parseSpan(null), null);
  assert.equal(parseSpan('abc'), null);
});

test('withTrend uses the given span', () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ date: `2024-01-${String(i + 1).padStart(2, '0')}`, value: (i % 5) * 2 + i / 3 }));
  const narrow = withTrend(rows, rows, 0.1).map((r) => r.valueSmooth);
  const wide = withTrend(rows, rows, 1).map((r) => r.valueSmooth);
  assert.deepEqual(withTrend(rows).map((r) => r.valueSmooth), withTrend(rows, rows, 0.2).map((r) => r.valueSmooth));
  assert.notDeepEqual(narrow, wide);
});

test('reason: the network cause behind "fetch failed", as the build log shows it', () => {
  const fetchFailed = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  const connect = Object.assign(new Error('Connect Timeout Error (attempted address: example.org:443, timeout: 10000ms)'), { code: 'UND_ERR_CONNECT_TIMEOUT' });
  assert.equal(reason(fetchFailed(connect)), 'fetch failed: UND_ERR_CONNECT_TIMEOUT Connect Timeout Error (attempted address: example.org:443, timeout: 10000ms)');
  assert.equal(reason(fetchFailed(Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }))), 'fetch failed: ECONNRESET read ECONNRESET');
  const both = Object.assign(new AggregateError([{ code: 'ETIMEDOUT' }, { code: 'ENETUNREACH' }], ''), { code: 'ETIMEDOUT' });
  assert.equal(reason(fetchFailed(both)), 'fetch failed: ETIMEDOUT, ENETUNREACH');
  assert.equal(reason(new DOMException('The operation was aborted due to timeout', 'TimeoutError')), 'The operation was aborted due to timeout');
  assert.equal(reason(new Error('HTTP 502')), 'HTTP 502');
});
