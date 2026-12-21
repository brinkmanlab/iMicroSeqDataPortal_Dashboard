// LOESS span analysis, page part (analysis.html?a=loess-span). Every number comes from public/analysis/loess-span/results.json,
// written by analysis/loess-span/run.mjs (method: analysis/loess-span/README.md). Nothing here is computed from live data.
// Browser globals are only touched inside functions, so the pure helpers import fine in Node.
import { PALETTE, OTHER_COLOR, SOURCE_URL, SARS2 } from './config.js';
import { embed, dataTable, getParam, setParams } from './charts.js';
import { getJSON } from './viral.js';

const DIR = 'analysis/loess-span/';
const KINDS = { site: 'Single site', combined: 'Combined (city or province)' };
const KIND_COLOR = { site: PALETTE[0], combined: PALETTE[1] };
const INK = '#52514e';
const ALL = 'All';

// Cited in the Methods and in analysis/loess-span/PEAKS.md; plain text (no links: no domain names in code).
export const REFERENCES = [
  'Cleveland WS, Devlin SJ. Locally weighted regression: an approach to regression analysis by local fitting. J Am Stat Assoc. 1988;83(403):596–610.',
  'Hastie T, Tibshirani R, Friedman J. The Elements of Statistical Learning. 2nd ed. Springer; 2009. Section 7.10 (one-standard-error rule).',
  'Roberts DR, et al. Cross-validation strategies for data with temporal, spatial, hierarchical, or phylogenetic structure. Ecography. 2017;40(8):913–929.',
  'Eilers PHC. A perfect smoother. Anal Chem. 2003;75(14):3631–3636.',
  'Public Health Agency of Canada. Respiratory Virus Detection Surveillance System: weekly laboratory detections by province and region, 2023-24 to 2025-26 season archives. Accessed 2026-12-21.',
  'Public Health Agency of Canada. National influenza annual report, Canada, 2022–2023. Can Commun Dis Rep. 2023;49(10).',
  'Public Health Agency of Canada. National influenza annual report, Canada, 2023–2024. Can Commun Dis Rep. 2024;50(11).',
  'Corchis-Scott R, et al. Emerg Infect Dis. 2024;30(8) (influenza A in wastewater, Windsor-Essex and Detroit).',
  'de Melo T, et al. Front Public Health. 2023. doi:10.3389/fpubh.2023.1141136 (influenza A in wastewater, Ajax).',
  'Front Public Health. 2023. doi:10.3389/fpubh.2023.1261165 (RSV in wastewater, Ottawa and Hamilton).',
  'PMCID PMC10678917 (influenza A in wastewater, Calgary).',
  'Research Square. Preprint rs-6997148 (national RSV peak weeks; not peer reviewed).',
];

// ─── Pure helpers (exported for tests) ───────────────────────────────────────

export const median = (a) => {
  const s = a.filter(Number.isFinite).sort((p, q) => p - q);
  if (!s.length) return null;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const pct = (v, d = 1) => (v == null || !Number.isFinite(v) ? '–' : `${(v * 100).toFixed(d).replace(/\.0+$/, '')}%`);
export const signed = (v, d = 1) => (v > 0 ? `+${pct(v, d)}` : pct(v, d).replace('-', '−'));
const pts = (v) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1).replace(/\.0$/, '')}`; // percentage points
const times = (v) => (v == null ? '–' : `${Number(v).toFixed(2)}×`);

// Spans marked 1 in mask -> runs of neighbouring spans: [[first, last], ...].
export function zoneRanges(spans, mask) {
  const out = [];
  spans.forEach((v, i) => {
    if (!mask[i]) return;
    if (i > 0 && mask[i - 1]) out[out.length - 1][1] = v;
    else out.push([v, v]);
  });
  return out;
}
export const rangeText = (r) => r.map(([a, b]) => (a === b ? `${a}` : `${a} to ${b}`)).join(' and ');
// "span 0.05", "spans 0.1 to 0.25", "spans 0.05 and 0.3 to 0.4"
export const spansText = (r) => `${r.length === 1 && r[0][0] === r[0][1] ? 'span' : 'spans'} ${rangeText(r)}`;

// Length of a series in days, first to last date.
export const seriesDays = (s) => Math.round((Date.parse(s.last) - Date.parse(s.first)) / 864e5);

export const LENGTH_BINS = [[0, 365, 'Under 1 year'], [365, 730, '1 to 2 years'], [730, 1095, '2 to 3 years'], [1095, Infinity, '3 years or more']];

// Per kind and length bin: how many series, and the median of each series' own best span and best window in days.
export function lengthBins(series, bins = LENGTH_BINS) {
  const out = [];
  for (const [lo, hi, bin] of bins) {
    for (const kind of Object.keys(KINDS)) {
      const ss = series.filter((s) => s.kind === kind && seriesDays(s) >= lo && seriesDays(s) < hi);
      if (ss.length) out.push({ bin, kind: KINDS[kind], series: ss.length, span: median(ss.map((s) => s.best)), window: median(ss.map((s) => s.bestWindow)) });
    }
  }
  return out;
}

// Key for one series in the URL: stable across reruns (no position).
export const seriesKey = (s) => [s.kind, s.id, s.organism, s.gene, s.unit].join('|');

// Name of a series in the menu: the place, plus the gene and unit only when needed to tell it from the others.
export function seriesNames(series) {
  const count = (f) => {
    const m = new Map();
    for (const s of series) m.set(f(s), (m.get(f(s)) || 0) + 1);
    return (s) => m.get(f(s));
  };
  const byPlace = count((s) => `${s.kind}|${s.label}|${s.organism}`);
  const byGene = count((s) => `${s.kind}|${s.label}|${s.organism}|${s.gene}`);
  return series.map((s) => {
    const gene = s.gene && s.gene !== '(blank)' ? s.gene : 'gene not provided';
    if (byPlace(s) === 1) return s.label;
    if (byGene(s) === 1) return `${s.label} (${gene})`;
    return `${s.label} (${gene}, ${s.unit})`;
  });
}

// Result statement under the single-series chart.
export function siteSentence(s, spans, current) {
  const ranges = zoneRanges(spans, s.inZone);
  const cur = current[s.kind];
  const curIn = Boolean(s.inZone[spans.indexOf(cur)]);
  const one = ranges.length === 1 && ranges[0][0] === ranges[0][1];
  const parts = [
    `n = ${s.dates} sampling dates (${s.first} to ${s.last}). Cross-validated error was lowest at span ${s.best};`,
    one ? 'no other span was within 1 SE of the minimum.' : `${spansText(ranges)} were within 1 SE of the minimum and were not distinguishable.`,
    `The ${s.kind === 'site' ? 'single-site' : 'combined-series'} default (${cur}) lay ${curIn ? 'within' : 'outside'} this range.`,
  ];
  // Dashboard's curve is unstable when a local fit has 3 or 4 points (README).
  const small = spans.filter((v) => Math.round(v * s.dates) <= 4);
  if (small.length) parts.push(`At span ${small.join(', ')}, each local fit used ${Math.max(3, Math.round(small[0] * s.dates))} neighbours, a regime in which the dashboard fit is numerically unstable.`);
  return parts.join(' ');
}

// ─── Checked against clinical peaks (peaks.json, written by analysis/loess-span/peaks.mjs) ──

export const VIRUSES = ['Influenza A', 'Influenza B', 'RSV', 'SARS-CoV-2'];

// One row per virus and span (up to maxSpan) for one kind of series. consistency: how much the lead or lag varies
// (median absolute deviation, days; null when the curve has no peak near the clinical one in half the pairs or more).
export function clinicalRows(P, kind, maxSpan = 1) {
  return P.results.filter((r) => r.kind === kind && r.virus !== 'All').flatMap((r) => r.rows
    .filter((x) => x.type === 'span' && x.value <= maxSpan)
    .map((x) => ({
      kind: KINDS[kind], virus: r.virus, span: x.value, consistency: x.consistency, cLo: x.consistencyCi?.[0] ?? null, cHi: x.consistencyCi?.[1] ?? null,
      medianOffset: x.medianOffset, medianAbs: x.medianAbs, lead7: x.shifted?.[1] ?? null, lead14: x.shifted?.[2] ?? null, lead21: x.shifted?.[3] ?? null,
      near: x.near, edge: x.edge, pairs: x.pairs,
    })));
}

// The fixed window in days with the steadiest lead or lag.
export const bestWindow = (r) => r.rows.filter((x) => x.type === 'window' && x.consistency != null).reduce((b, x) => (!b || x.consistency < b.consistency ? x : b), null);

// Signed number of days, typographic minus.
export const days = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
const groupText = (spans, group) => spansText(zoneRanges(spans, spans.map((v) => (group.includes(v) ? 1 : 0))));
const ci = (c) => (c && c[0] != null && c[1] != null ? ` (95% CI ${c[0]}–${c[1]})` : '');

// Result statement for one virus and kind at the current default; the primary outcome is the offset's consistency.
export function clinicalSentence(r, current, spans) {
  const c = r.rows.find((x) => x.type === 'span' && x.value === current);
  const w = bestWindow(r);
  const head = `${r.virus} (n = ${r.pairs} season peaks, ${r.series} series). Most consistent: ${groupText(spans, r.steadyGroup)}; default ${current} ${r.currentSteady ? 'within' : 'outside'} this group.`;
  const at = c.consistency == null
    ? ` At ${current}, no local maximum lay within the matching window in ${pct(c.edge, 0)} of pairs.`
    : ` At ${current}: MAD ${c.consistency} d${ci(c.consistencyCi)}, median offset ${days(c.medianOffset)} d${c.edge ? `, no local maximum in ${pct(c.edge, 0)} of pairs` : ''}.`;
  return head + at + (w ? ` Most consistent fixed window: ${w.value} d (MAD ${w.consistency} d).` : '');
}

// Sensitivity: whether the default stayed within the 95% interval of the closest span at each assumed lead.
export function leadText(r) {
  const ins = r.byLead.filter((g) => g.currentIn).map((g) => `${-g.lead}`);
  if (ins.length === r.byLead.length) return 'Within interval at all assumed leads';
  if (!ins.length) return 'Outside interval at all assumed leads';
  return `Within interval at ${ins.join(', ')} d only`;
}

// ─── Charts ──────────────────────────────────────────────────────────────────

const base = (height) => ({ width: 'container', height, autosize: { type: 'fit', contains: 'padding' } });
const spanX = { field: 'span', type: 'quantitative', title: 'LOESS span', scale: { domain: [0, 1] }, axis: { values: [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], labelOverlap: true } };
// Colour by kind of series, in fixed palette order; only the kinds in rows get a legend entry.
const kindColor = (rows) => {
  const present = Object.keys(KINDS).filter((k) => rows.some((r) => r.kind === KINDS[k]));
  return {
    field: 'kind', type: 'nominal', title: null,
    scale: { domain: present.map((k) => KINDS[k]), range: present.map((k) => KIND_COLOR[k]) },
    legend: { orient: 'bottom', direction: 'horizontal' },
  };
};

// One series: error relative to its best span, one-SE threshold, in-zone spans shaded, current default marked.
function siteSpec(s, spans, current) {
  const rows = spans.map((span, i) => ({ span, rel: s.rel[i], zone: s.inZone[i] ? 'Within 1 SE of minimum' : 'Outside 1 SE' }));
  const threshold = 1 + s.se;
  const top = Math.max(...s.rel, threshold);
  const log = top > 4;
  const y = { field: 'rel', type: 'quantitative', title: `CV error / series minimum${log ? ' (log scale)' : ''}`, scale: log ? { type: 'log' } : { zero: false, nice: true } };
  const zones = zoneRanges(spans, s.inZone).map(([a, b]) => ({ a: a - 0.02, b: b + 0.02 }));
  const cur = current[s.kind];
  return {
    ...base(320),
    description: 'Cross-validated error by LOESS span for the selected series',
    layer: [
      { data: { values: zones }, mark: { type: 'rect', color: PALETTE[0], opacity: 0.1, clip: true }, encoding: { x: { field: 'a', type: 'quantitative', scale: spanX.scale }, x2: { field: 'b' } } },
      { data: { values: [{ t: threshold }] }, mark: { type: 'rule', color: INK, strokeDash: [4, 4] }, encoding: { y: { field: 't', type: 'quantitative' } } },
      { data: { values: [{ t: threshold, span: 1 }] }, mark: { type: 'text', align: 'right', baseline: 'bottom', dy: -3, color: INK, fontSize: 11 }, encoding: { x: { field: 'span', type: 'quantitative' }, y: { field: 't', type: 'quantitative' }, text: { value: 'minimum + 1 SE' } } },
      { data: { values: [{ span: cur }] }, mark: { type: 'rule', color: INK }, encoding: { x: { field: 'span', type: 'quantitative' } } },
      { data: { values: [{ span: cur }] }, mark: { type: 'text', align: 'left', baseline: 'top', dx: 4, y: 2, color: INK, fontSize: 11 }, encoding: { x: { field: 'span', type: 'quantitative' }, text: { value: `default ${cur}` } } },
      { data: { values: rows }, mark: { type: 'line', color: PALETTE[0] }, encoding: { x: spanX, y } },
      {
        data: { values: rows },
        mark: { type: 'point', filled: true, size: 70 },
        encoding: {
          x: spanX, y,
          color: { field: 'zone', type: 'nominal', title: null, scale: { domain: ['Within 1 SE of minimum', 'Outside 1 SE'], range: [PALETTE[0], OTHER_COLOR] }, legend: { orient: 'bottom', direction: 'horizontal' } },
          tooltip: [{ field: 'span', title: 'Span' }, { field: 'rel', title: 'CV error / minimum', format: '.3f' }, { field: 'zone', title: '1-SE rule' }],
        },
      },
    ],
  };
}

// Several lines over span, one per kind, with the current defaults marked as dashed rules in each kind's colour.
function kindLines(rows, { field, title, format, current, height = 280 }) {
  const marks = current ? Object.entries(current).map(([k, span]) => ({ span, kind: KINDS[k], label: `default ${span}` })) : [];
  const color = kindColor(rows);
  return {
    ...base(height),
    description: title,
    layer: [
      ...(marks.length ? [{
        data: { values: marks }, mark: { type: 'rule', strokeDash: [4, 4] },
        encoding: { x: { field: 'span', type: 'quantitative' }, color, tooltip: [{ field: 'kind', title: 'Series' }, { field: 'label', title: 'Current' }] },
      }] : []),
      { data: { values: rows }, mark: { type: 'line' }, encoding: { x: spanX, y: { field, type: 'quantitative', title, axis: { format } }, color } },
      {
        data: { values: rows },
        mark: { type: 'point', filled: true },
        encoding: {
          x: spanX, y: { field, type: 'quantitative', axis: { format } }, color,
          tooltip: [{ field: 'kind', title: 'Series' }, { field: 'span', title: 'Span' }, { field, title, format }],
        },
      },
    ],
  };
}

// One value by span, one line per virus (palette order), current default marked. field: 'consistency' or 'medianOffset'.
function virusLines(rows, current, title, field) {
  const x = { ...spanX, scale: { domain: [0, 0.5] }, axis: { values: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5], labelOverlap: true } };
  const color = { field: 'virus', type: 'nominal', title: null, scale: { domain: VIRUSES, range: VIRUSES.map((_, i) => PALETTE[i]) }, legend: { orient: 'bottom', direction: 'horizontal' } };
  const y = field === 'consistency'
    ? { field, type: 'quantitative', title: 'MAD of offset (d)' }
    : { field, type: 'quantitative', title: 'Median offset (d)' };
  return {
    ...base(260),
    description: title,
    title: { text: title, fontSize: 12, fontWeight: 500, color: INK },
    layer: [
      { data: { values: [{ span: current }] }, mark: { type: 'rule', color: INK, strokeDash: [4, 4] }, encoding: { x: { field: 'span', type: 'quantitative' } } },
      { data: { values: [{ span: current }] }, mark: { type: 'text', align: 'left', baseline: 'top', dx: 4, y: 2, color: INK, fontSize: 11 }, encoding: { x: { field: 'span', type: 'quantitative' }, text: { value: `default ${current}` } } },
      { data: { values: rows }, mark: { type: 'line' }, encoding: { x, y, color } },
      {
        data: { values: rows },
        mark: { type: 'point', filled: true },
        encoding: {
          x, y, color,
          tooltip: [{ field: 'virus', title: 'Virus' }, { field: 'span', title: 'Span' }, { field: 'consistency', title: 'MAD of offset (d)' },
            { field: 'cLo', title: '95% CI, lower' }, { field: 'cHi', title: '95% CI, upper' }, { field: 'medianOffset', title: 'Median offset (d; negative, wastewater first)' },
            { field: 'medianAbs', title: 'Median absolute offset (d)' }, { field: 'edge', title: 'No local maximum in window', format: '.0%' }, { field: 'pairs', title: 'Season peaks (n)' }],
        },
      },
    ],
  };
}

// Grouped bars by series-length bin, one bar per kind.
function binBars(rows, field, title) {
  return {
    ...base(240),
    description: title,
    data: { values: rows },
    mark: { type: 'bar' },
    encoding: {
      x: { field: 'bin', type: 'nominal', title: 'Series length', sort: LENGTH_BINS.map((b) => b[2]), axis: { labelAngle: 0, labelLimit: 120 } },
      xOffset: { field: 'kind', type: 'nominal', sort: Object.values(KINDS) },
      y: { field, type: 'quantitative', title },
      color: kindColor(rows),
      tooltip: [{ field: 'kind', title: 'Series' }, { field: 'bin', title: 'Length' }, { field: 'series', title: 'Series (n)' }, { field, title }],
    },
  };
}

// ─── Page ────────────────────────────────────────────────────────────────────

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

function section(id, title, sub, body) {
  return `<section class="panel panel-wide analysis-section" id="${id}">
    <header class="panel-header"><h2>${title}</h2></header>
    ${sub ? `<p class="panel-subtitle">${sub}</p>` : ''}
    ${body}
  </section>`;
}

// Open table; columns of words are left-aligned, numbers right-aligned.
const TEXT_COLS = new Set(['kind', 'organism', 'label', 'setting', 'block', 'verdict', 'virus', 'group', 'inBest', 'window', 'note']);
function table(columns, rows) {
  const cls = (c) => (TEXT_COLS.has(c.key) ? '' : ' class="num"');
  return `<div class="analysis-table-wrap"><table class="analysis-table"><thead><tr>${columns.map((c) => `<th${cls(c)}>${esc(c.label)}</th>`).join('')}</tr></thead>
    <tbody>${rows.map((r) => `<tr${r.cls ? ` class="${r.cls}"` : ''}>${columns.map((c) => `<td${cls(c)}>${esc(r[c.key] ?? '–')}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ─── Fits restricted to a 12-month display window (results-12m.json, written by analysis/loess-span/run-window.mjs) ──

// One kind's result on 12-month views, as a sentence.
export function viewSentence(V, kind) {
  const s = V.span[kind], cur = V.current[kind];
  const head = `${kind === 'site' ? 'Single site' : 'Combined'} (n = ${s.views} views of ${s.series} series; median ${s.datesMedian} sampling dates per view): `
    + `the proportion within 1 SE was highest at ${s.recommended} (${pct(s.recommendedInZone)})`;
  if (s.recommended === cur) return `${head}; the default (${cur}) was retained.`;
  return `${head}, against ${pct(s.currentInZone)} for the default ${cur}; difference ${pts(s.diff)} percentage points (95% CI ${pts(s.diffCi[0])} to ${pts(s.diffCi[1])}; bootstrap over series)`
    + `${s.tied ? ', not significant' : ''}.`;
}
const viewPick = (V) => {
  const a = V.span.site.tied ? V.current.site : V.span.site.recommended, b = V.span.combined.tied ? V.current.combined : V.span.combined.recommended;
  return a === b ? String(a) : `${a} / ${b}`;
};
const viewTile = (V) => {
  const s = V.span.site, c = V.span.combined;
  return `Post hoc, fits on ${V.settings.viewDays}-day windows as drawn by the viral load chart (${s.views} single-site, ${c.views} combined views). `
    + `Span ${s.recommended} within 1 SE in ${pct(s.recommendedInZone)} vs ${pct(s.currentInZone)} for ${V.current.site} (single site; ${pts(s.diff)} points, 95% CI ${pts(s.diffCi[0])} to ${pts(s.diffCi[1])}); `
    + `${c.recommended} in ${pct(c.recommendedInZone)} vs ${pct(c.currentInZone)} for ${V.current.combined} (combined; ${pts(c.diff)}, ${pts(c.diffCi[0])} to ${pts(c.diffCi[1])}). Defaults not changed.`;
};

async function viewSection($, V) {
  const spans = V.settings.spans, kinds = Object.keys(V.span);
  const rows = kinds.flatMap((k) => V.span[k].curve.map((p) => ({ kind: KINDS[k], span: p.value, inZone: p.inZone, median: p.median, newest: V.span[k].newestInZone[spans.indexOf(p.value)] })));
  const ps = [
    embed($('ls-view-share'), kindLines(rows, { field: 'inZone', title: 'Proportion within 1 SE of minimum', format: '.0%', current: V.current })),
    embed($('ls-view-median'), kindLines(rows, { field: 'median', title: 'Median relative CV error', format: '.2f', current: V.current })),
  ];
  const W = V.window.site, WC = V.window.combined;
  const newest = (k) => { const z = V.span[k].newestInZone, m = Math.max(...z); return `${spansText(zoneRanges(spans, z.map((v) => v >= m - 0.02)))} (${pct(m)})`; };
  $('ls-view-text').innerHTML = `<ul>${kinds.map((k) => `<li>${esc(viewSentence(V, k))}</li>`).join('')}</ul>
    <p>Restricted to the most recent view of each series (the chart's opening view; ${V.span.site.newestViews} and ${V.span.combined.newestViews} views), the proportion within 1 SE was highest at ${newest('site')} for single sites and ${newest('combined')} for combined series.
    The best single span gave a median relative error of ${times(W.spanRel.median)} (single site, span ${W.bestSpan}) and ${times(WC.spanRel.median)} (combined, ${WC.bestSpan}); the best fixed window, ${W.bestWindow} d, gave ${times(W.windowRel.median)} and ${times(WC.windowRel.median)}.
    Within a 365-day view, span 0.3 corresponds to a local window of about ${Math.round(0.3 * 365)} d, comparable to the 70–112-d windows favoured in the whole-series and clinical analyses.</p>`;
  dataTable($('ls-view-table'), [{ key: 'kind', label: 'Series' }, { key: 'span', label: 'Span' }, { key: 'inZone', label: 'Proportion within 1 SE' }, { key: 'newest', label: 'Proportion within 1 SE, most recent view' }, { key: 'median', label: 'Median relative error' }],
    rows, { file: 'loess-span-12-month', title: 'All spans (data table)' });
  const C = V.clinical;
  $('ls-view-clin-text').innerHTML = `<p>Each of ${C.pairs} pairs (${C.series} series) was refitted on a 365-day window only: the season (late August to late August) for influenza and RSV, and a window centred on the clinical peak for SARS-CoV-2. Matching and scoring as above.</p>`;
  const cols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, { key: 'pairs', label: 'Season peaks' }, { key: 'best', label: 'Most consistent span' },
    { key: 'group', label: 'Equivalent spans (95% CI)' }, { key: 'inBest', label: 'Default equivalent' }, { key: 'mad', label: 'MAD at default (d)' },
    { key: 'offset', label: 'Median offset at default (d)' }, { key: 'edge', label: 'No local maximum' }, { key: 'window', label: 'Most consistent window (MAD, d)' }];
  $('ls-view-clin-table').innerHTML = table(cols, C.results.map((r) => ({
    kind: KINDS[r.kind], virus: r.virus, pairs: r.pairs, best: r.steadiest ?? '–', group: rangeText(zoneRanges(spans, spans.map((v) => (r.steadyGroup.includes(v) ? 1 : 0)))),
    inBest: r.currentSteady ? 'Yes' : 'No', mad: r.atDefault.consistency == null ? 'n/a' : `${r.atDefault.consistency}${ci(r.atDefault.consistencyCi)}`,
    offset: days(r.atDefault.medianOffset), edge: pct(r.atDefault.edge, 0), window: r.bestWindow ? `${r.bestWindow.value} d (${r.bestWindow.consistency})` : '–',
    cls: r.currentSteady ? '' : 'analysis-flag',
  })));
  const fa = C.results.find((r) => r.kind === 'site' && r.virus === 'Influenza A');
  if (fa && !fa.currentSteady && fa.bySeason?.length) {
    $('ls-view-clin-table').insertAdjacentHTML('beforeend', `<p class="analysis-text">Influenza A, single sites: span ${fa.steadiest} was most consistent overall, but by season the MAD at ${V.current.site} and at ${fa.steadiest} was `
      + `${fa.bySeason.map((s) => `${s.atDefault} and ${s.atSteadiest} d in ${s.season} (n = ${s.pairs})`).join('; ')}. `
      + 'The difference arose in 2024-25, when smaller spans resolved two influenza A waves at many sites: a span near 1 merged them into one maximum close to the clinical peak, whereas smaller spans located the higher wave. '
      + 'The result reflects the one-peak-per-season matching rule rather than better representation of the data.</p>');
  }
  await Promise.all(ps);
}

function tiles(R, V) {
  const site = R.span.site, comb = R.span.combined;
  const alt = R.benchmarks.site.filter((b) => b.method !== 'loess2').sort((a, b) => a.medianRatio - b.medianRatio)[0];
  const passed = Object.values(R.benchmarks).flat().filter((b) => b.passes);
  const pick = (k, sp) => (sp.tied ? R.current[k] : sp.recommended);
  const tile = (label, value, sub) => `<article class="hero-card"><div class="hero-label">${label}</div><div class="hero-value">${value}</div><div class="analysis-tile-sub">${sub}</div></article>`;
  const close = (sp) => spansText(zoneRanges(R.settings.spans, sp.curve.map((p) => p.inZone >= sp.recommendedInZone - 0.02)));
  const kindSub = (k, sp) => (sp.recommended === R.current[k]
    ? `Default retained. Within 1 SE of the series minimum in ${pct(sp.currentInZone)} of ${R.counts[k]} series, the highest of any span; ${close(sp)} within 2 percentage points.`
    : `Span ${sp.recommended} within 1 SE in ${pct(sp.recommendedInZone)} of ${R.counts[k]} series vs ${pct(sp.currentInZone)} for ${R.current[k]}; `
      + `difference ${pts(sp.diff)} points (95% CI ${pts(sp.diffCi[0])} to ${pts(sp.diffCi[1])})${sp.tied ? `. Not significant; default ${R.current[k]} retained` : ''}.`);
  return `<div class="hero-cards analysis-tiles">
    ${tile('Single-site span', pick('site', site), kindSub('site', site))}
    ${tile('Combined-series span', pick('combined', comb), kindSub('combined', comb))}
    ${tile('Smoother', passed.length ? `${esc(passed[0].label)} met criterion` : 'LOESS retained',
      passed.length ? `${esc(passed[0].label)} met the pre-specified replacement criterion.`
        : `No alternative met the pre-specified criterion. Closest: ${esc(alt.label.toLowerCase())}, median error ${signed(alt.medianRatio - 1)} vs LOESS; ≥10% lower error in ${pct(alt.shareBetter10, 0)} of series.`)}
    ${tile('Width of 1-SE span interval', site.zoneWidthMedian,
      `Median width of the interval of spans within 1 SE of the minimum (single sites, n = ${R.counts.site}). Neighbouring spans were generally not distinguishable.`)}
    ${V ? tile('12-month display window', viewPick(V), viewTile(V)) : ''}
  </div>`;
}

function markup(R, entry, V) {
  const S = R.settings;
  const date = new Date(R.dataAsOf).toISOString().slice(0, 10);
  return `
  <header class="explore-header">
    <div class="explore-kicker">
      <span class="explore-badge">Analysis</span>
      <h2 class="explore-kicker-text">${esc(R.title)}</h2>
    </div>
    <p class="explore-subtitle">Snapshot ${date}; n = ${R.counts.series} viral load series (${R.counts.site} single sites, ${R.counts.combined} city or province aggregates), each with ≥${S.minDates} sampling dates.</p>
    <p class="explore-subtitle">Proof of concept demonstration purposes only. Not for scientific interpretation.</p>
  </header>
  ${section('ls-summary', 'Summary', '', `
    <div class="analysis-text">
      <p><strong>Objective.</strong> To select the LOESS span of the viral load trend lines by out-of-sample prediction error rather than visual judgement, and to test whether an alternative smoother performed better.</p>
      <p><strong>Methods.</strong> Each series was fitted at ${S.spans.length} spans (${S.spans[0]} to ${S.spans.at(-1)}) and ${S.windows.length} fixed windows (${S.windows[0]} to ${S.windows.at(-1)} d). Prediction error was estimated by blocked cross-validation (${S.block}-day blocks, ${S.folds} folds); spans within 1 SE of a series' minimum were considered equivalent. Peak timing was assessed in ${R.sim.series} simulated series with known curves and against provincial laboratory test-positivity peaks (PHAC, 2023-24 to 2025-26).${V ? ` Post hoc, the analysis was repeated on fits restricted to ${V.settings.viewDays}-day windows, as the viral load chart draws by default.` : ''}</p>
    </div>
    ${tiles(R, V)}`)}
  ${section('ls-how', 'Methods', '', '<div class="analysis-method" id="ls-method"></div>')}
  ${section('ls-site', 'Cross-validated error by span: individual series', 'Error relative to the series minimum. Shaded spans lie within 1 SE of the minimum.', `
    <div class="axis-selects analysis-controls">
      <label class="field-select"><span class="label">Organism</span><select id="ls-organism"></select></label>
      <label class="field-select analysis-series-select"><span class="label">Series</span><select id="ls-series"></select></label>
    </div>
    <div id="ls-site-chart" class="analysis-chart"></div>
    <p class="analysis-text" id="ls-site-text" role="status"></p>
    <div id="ls-site-table"></div>`)}
  ${section('ls-all', 'Cross-validated error by span: all series', 'Left: proportion of series in which each span lay within 1 SE of the series minimum. Right: median error relative to the lowest error attained by any smoother on the same series.', `
    <div class="analysis-pair">
      <div id="ls-share-chart" class="analysis-chart"></div>
      <div id="ls-median-chart" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-all-text"></p>
    <div id="ls-all-table"></div>`)}
  ${section('ls-window', 'Span as a fraction of observations versus a fixed window in days', 'A span of 0.2 fits each point from the nearest 20% of a series\' dates: a few weeks in a short series, several months in a long one.', `
    <div class="analysis-pair">
      <div id="ls-bin-span" class="analysis-chart"></div>
      <div id="ls-bin-window" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-window-text"></p>
    <div id="ls-bin-table"></div>
    <h3 class="analysis-h3">By organism</h3>
    <div id="ls-org-table"></div>`)}
  ${section('ls-peaks', 'Peak timing in simulated series and end-point revision', 'Left: error in peak date, simulated series with known curves. Right: change in the fitted value at the last date after 4 further weeks of data.', `
    <div class="analysis-pair">
      <div id="ls-peak-chart" class="analysis-chart"></div>
      <div id="ls-rev-chart" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-peaks-text"></p>
    <div id="ls-peaks-table"></div>`)}
  ${section('ls-clinical', 'Agreement with clinical laboratory peaks', 'Primary outcome: consistency of the wastewater–clinical peak offset (median absolute deviation, MAD, d), which does not penalise a constant lead. Gaps indicate no local maximum within the matching window in ≥50% of pairs.', `
    <div class="analysis-pair">
      <div id="ls-clin-site" class="analysis-chart"></div>
      <div id="ls-clin-combined" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-clin-text"></div>
    <div id="ls-clin-table"></div>
    <h3 class="analysis-h3">Median offset by span</h3>
    <div class="analysis-pair">
      <div id="ls-clin-off-site" class="analysis-chart"></div>
      <div id="ls-clin-off-combined" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-clin-off-text"></div>
    <h3 class="analysis-h3">Sensitivity to an assumed wastewater lead</h3>
    <div class="analysis-text" id="ls-clin-lead-text"></div>
    <div id="ls-clin-lead-table"></div>
    <div id="ls-clin-pairs"></div>`)}
  ${V ? section('ls-view', `Fits restricted to a ${V.settings.viewDays / 365 === 1 ? '12-month' : `${V.settings.viewDays}-day`} display window`, `Post hoc. Each series was cut into non-overlapping ${V.settings.viewDays}-day windows ending at its last date; LOESS was fitted to the data within each window only, as on the viral load chart with Full-series LOESS off. Cross-validation and the one-SE rule as above.`, `
    <div class="analysis-pair">
      <div id="ls-view-share" class="analysis-chart"></div>
      <div id="ls-view-median" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-view-text"></div>
    <div id="ls-view-table"></div>
    <h3 class="analysis-h3">Agreement with clinical laboratory peaks, 12-month fits</h3>
    <div class="analysis-text" id="ls-view-clin-text"></div>
    <div id="ls-view-clin-table"></div>`) : ''}
  ${section('ls-bench', 'Alternative smoothers', `Each smoother at its best global setting, compared with LOESS (degree 2) at its best span. Pre-specified replacement criterion: ≥${pct(S.switchGain, 0)} lower cross-validated error in >${pct(S.switchShare, 0)} of series, without loss of peak accuracy.`, `
    <h3 class="analysis-h3">${KINDS.site}</h3><div id="ls-bench-site"></div>
    <h3 class="analysis-h3">${KINDS.combined}</h3><div id="ls-bench-combined"></div>
    <p class="analysis-text" id="ls-bench-text"></p>`)}
  ${section('ls-limits', 'Limitations', '', '<div class="analysis-text" id="ls-limits-text"></div>')}
  ${section('ls-refs', 'References', '', `<ol class="analysis-text analysis-refs">${REFERENCES.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>`)}
  <p class="analysis-foot">Analysis run ${new Date(entry.ranAt).toISOString().slice(0, 10)} from the snapshot ${esc(R.snapshot)}.</p>`;
}

// Section "Checked against clinical peaks": its own file, so the rest of the page shows if it is missing.
async function clinical($, R, entry) {
  let P;
  try {
    P = await getJSON(`${DIR}peaks.json?v=${encodeURIComponent(entry.ranAt)}`);
  } catch {
    $('ls-clinical').hidden = true;
    return;
  }
  const spans = R.settings.spans;
  const site = clinicalRows(P, 'site', 0.5), comb = clinicalRows(P, 'combined', 0.5);
  const ps = [
    embed($('ls-clin-site'), virusLines(site, P.current.site, KINDS.site, 'consistency')), embed($('ls-clin-combined'), virusLines(comb, P.current.combined, KINDS.combined, 'consistency')),
    embed($('ls-clin-off-site'), virusLines(site, P.current.site, KINDS.site, 'medianOffset')), embed($('ls-clin-off-combined'), virusLines(comb, P.current.combined, KINDS.combined, 'medianOffset')),
  ];
  const viruses = (kind) => P.results.filter((r) => r.kind === kind && r.virus !== 'All');
  const text = (kind) => viruses(kind).map((r) => `<li>${esc(clinicalSentence(r, P.current[kind], spans))}</li>`).join('');
  $('ls-clin-text').innerHTML = `<p><strong>${KINDS.site}</strong></p><ul>${text('site')}</ul><p><strong>${KINDS.combined}</strong></p><ul>${text('combined')}</ul>
    <p>MAD: median absolute deviation of the offset (wastewater minus clinical peak date); negative offsets indicate that wastewater peaked first. Matching rules: <a href="${SOURCE_URL}/blob/main/analysis/loess-span/PEAKS.md">PEAKS.md</a>.</p>`;
  const cols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, { key: 'pairs', label: 'Season peaks' }, { key: 'series', label: 'Series' },
    { key: 'best', label: 'Most consistent span' }, { key: 'group', label: 'Equivalent spans (95% CI)' }, { key: 'inBest', label: 'Default equivalent' },
    { key: 'spread', label: 'MAD at default (d)' }, { key: 'offset', label: 'Median offset at default (d)' }, { key: 'edge', label: 'No local maximum' }, { key: 'window', label: 'Most consistent window (MAD, d)' }];
  const rows = P.results.map((r) => {
    const c = r.rows.find((x) => x.type === 'span' && x.value === P.current[r.kind]);
    const w = bestWindow(r);
    return {
      kind: KINDS[r.kind], virus: r.virus, pairs: r.pairs, series: r.series, best: r.steadiest ?? '–',
      group: rangeText(zoneRanges(spans, spans.map((v) => (r.steadyGroup.includes(v) ? 1 : 0)))), inBest: r.currentSteady ? 'Yes' : 'No',
      spread: c.consistency ?? 'n/a', offset: c.medianOffset, edge: pct(c.edge, 0), window: w ? `${w.value} d (${w.consistency})` : '–',
      cls: r.currentSteady ? '' : 'analysis-flag',
    };
  });
  $('ls-clin-table').innerHTML = `${table(cols, rows)}<div id="ls-clin-csv"></div>`;
  dataTable($('ls-clin-csv'), [...cols.slice(0, 2), { key: 'span', label: 'Span' }, { key: 'consistency', label: 'MAD (d)' }, { key: 'cLo', label: '95% CI, lower' }, { key: 'cHi', label: '95% CI, upper' },
    { key: 'medianOffset', label: 'Median offset (d)' }, { key: 'medianAbs', label: 'Median |offset| (d)' }, { key: 'lead7', label: 'Median |offset + 7| (d)' }, { key: 'lead14', label: 'Median |offset + 14| (d)' },
    { key: 'lead21', label: 'Median |offset + 21| (d)' }, { key: 'near', label: 'Within 14 d' }, { key: 'edge', label: 'No local maximum' }, { key: 'pairs', label: 'Season peaks (n)' }],
  [...clinicalRows(P, 'site'), ...clinicalRows(P, 'combined')], { file: 'loess-span-clinical', title: 'All spans (data table)' });
  // (c) How the median offset moves with the span, among the spans most series could use (0.05 to 0.3).
  const offsets = (r) => r.rows.filter((x) => x.type === 'span' && x.value <= 0.3).map((x) => x.medianOffset);
  const spread = () => Math.max(...P.results.filter((r) => r.virus !== 'All' && r.virus !== 'SARS-CoV-2').map((r) => Math.max(...offsets(r)) - Math.min(...offsets(r))));
  const move = (r) => {
    const v = r.rows.filter((x) => x.type === 'span' && x.value <= 0.3).map((x) => x.medianOffset);
    const d = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
    return `${d(Math.min(...v))} to ${d(Math.max(...v))}`;
  };
  $('ls-clin-off-text').innerHTML = `<p>Range of the median offset over spans 0.05–0.3 (single site; combined):</p><ul>${viruses('site').map((r) => {
    const k = viruses('combined').find((x) => x.virus === r.virus);
    return `<li>${esc(r.virus)}: ${move(r)} d; ${k ? move(k) : '–'} d.</li>`;
  }).join('')}</ul><p>For influenza and RSV, the median offset varied by ≤${spread()} d over this range and not monotonically, indicating that the offset was not an artefact of smoothing. For SARS-CoV-2, the offset increased with span as the curve ceased to resolve individual waves.</p>`;
  // (b) Sensitivity to an expected lead.
  $('ls-clin-lead-text').innerHTML = '<p>Span minimising the median |offset − <em>L</em>| for an assumed wastewater lead <em>L</em> of 0, 7, 14 or 21 d.</p>';
  const leadCols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, ...[0, 1, 2, 3].map((k) => ({ key: `l${k}`, label: ['L = 0 d', 'L = 7 d', 'L = 14 d', 'L = 21 d'][k] })), { key: 'note', label: 'Default' }];
  $('ls-clin-lead-table').innerHTML = table(leadCols, P.results.filter((r) => r.virus !== 'All').map((r) => ({
    kind: KINDS[r.kind], virus: r.virus, ...Object.fromEntries(r.byLead.map((g, k) => [`l${k}`, `${g.best}${g.currentIn ? '' : ' *'}`])),
    note: leadText(r), cls: r.byLead.every((g) => g.currentIn) ? '' : 'analysis-flag',
  }))) + '<p class="analysis-text">* Default outside the 95% CI of the minimising span.</p>';
  dataTable($('ls-clin-pairs'), [{ key: 'kind', label: 'Series' }, { key: 'label', label: 'Place' }, { key: 'virus', label: 'Virus' }, { key: 'gene', label: 'Gene' }, { key: 'unit', label: 'Unit' },
    { key: 'geo', label: 'Clinical geography' }, { key: 'season', label: 'Season' }, { key: 'clinical', label: 'Clinical peak' }, { key: 'offset', label: 'Offset at default (d)' }],
  P.pairsAtDefault.map((p) => ({ ...p, kind: KINDS[p.kind] })), { file: 'loess-span-clinical-pairs', title: 'All season peaks at the default span (data table)' });
  await Promise.all(ps);
}

export async function render(rootEl, R, entry) {
  // 12-month display-window results (results-12m.json, written by analysis/loess-span/run-window.mjs): optional.
  let V = null;
  try { V = await getJSON(`${DIR}results-12m.json?v=${encodeURIComponent(entry.ranAt)}`); } catch { /* section and tile left out */ }
  rootEl.innerHTML = markup(R, entry, V);
  const $ = (id) => rootEl.querySelector(`#${id}`);
  const spans = R.settings.spans;
  const draws = [];

  // (b) My site.
  const names = seriesNames(R.series);
  const all = R.series.map((s, i) => ({ ...s, name: names[i], key: seriesKey(s) }));
  const organisms = [...new Set(all.map((s) => s.organism))].sort((a, b) => all.filter((s) => s.organism === b).length - all.filter((s) => s.organism === a).length);
  const orgEl = $('ls-organism'), serEl = $('ls-series');
  orgEl.append(new Option(ALL, ALL), ...organisms.map((o) => new Option(o, o)));
  const wantKey = getParam('series');
  const wanted = all.find((s) => s.key === wantKey);
  orgEl.value = organisms.includes(getParam('organism')) ? getParam('organism') : wanted ? wanted.organism : ALL;
  const fillSeries = (keep) => {
    const org = orgEl.value;
    const list = all.filter((s) => org === ALL || s.organism === org);
    serEl.replaceChildren();
    for (const kind of Object.keys(KINDS)) {
      const g = document.createElement('optgroup');
      g.label = KINDS[kind];
      for (const s of list.filter((x) => x.kind === kind).sort((a, b) => a.province.localeCompare(b.province) || a.name.localeCompare(b.name))) {
        g.append(new Option(org === ALL ? `${s.name} · ${s.organism}` : s.name, s.key));
      }
      if (g.children.length) serEl.append(g);
    }
    // Default: the single site with the most dates, SARS-CoV-2 first when all organisms are listed
    // (a combined series if the organism has no single site).
    const rank = (s) => [s.kind === 'site', org !== ALL || s.organism === SARS2, s.dates];
    const better = (a, b) => { const p = rank(a), q = rank(b); return p[0] - q[0] || p[1] - q[1] || p[2] - q[2]; };
    const most = list.reduce((b, s) => (!b || better(s, b) > 0 ? s : b), null);
    serEl.value = list.some((s) => s.key === keep) ? keep : most?.key ?? '';
  };
  const showSite = async () => {
    const s = all.find((x) => x.key === serEl.value);
    setParams({ organism: orgEl.value === ALL ? null : orgEl.value, series: s ? s.key : null });
    if (!s) return;
    $('ls-site-text').textContent = siteSentence(s, spans, R.current)
      + ` Optimal fixed window: ${s.bestWindow} d.`;
    dataTable($('ls-site-table'), [{ key: 'span', label: 'Span' }, { key: 'rel', label: 'CV error / series minimum' }, { key: 'zone', label: 'Within 1 SE of minimum' }],
      spans.map((span, i) => ({ span, rel: s.rel[i], zone: s.inZone[i] ? 'yes' : 'no' })), { file: 'loess-span-series' });
    await embed($('ls-site-chart'), siteSpec(s, spans, R.current));
  };
  fillSeries(wanted?.key);
  orgEl.onchange = () => { fillSeries(serEl.value); showSite(); };
  serEl.onchange = showSite;
  draws.push(showSite());

  // (c) Across all series.
  const kinds = Object.keys(R.span);
  const curveRows = kinds.flatMap((k) => R.span[k].curve.map((p) => ({ kind: KINDS[k], span: p.value, inZone: p.inZone, median: p.median, p25: p.p25, p75: p.p75, p90: p.p90 })));
  draws.push(embed($('ls-share-chart'), kindLines(curveRows, { field: 'inZone', title: 'Proportion within 1 SE of minimum', format: '.0%', current: R.current })));
  draws.push(embed($('ls-median-chart'), kindLines(curveRows, { field: 'median', title: 'Median relative CV error', format: '.2f', current: R.current })));
  $('ls-all-text').textContent = kinds.map((k) => {
    const sp = R.span[k];
    const near = zoneRanges(spans, sp.curve.map((p) => p.inZone >= sp.recommendedInZone - 0.02));
    const one = near.length === 1 && near[0][0] === near[0][1];
    return `${KINDS[k]} (n = ${R.counts[k]}): the proportion within 1 SE was highest at ${sp.recommended} (${pct(sp.recommendedInZone)})`
      + `${one ? '' : `; ${spansText(near)} lay within 2 percentage points`}; median relative error was lowest at ${sp.lowestMedian}.`;
  }).join(' ');
  dataTable($('ls-all-table'), [{ key: 'kind', label: 'Series' }, { key: 'span', label: 'Span' }, { key: 'inZone', label: 'Proportion within 1 SE' },
    { key: 'median', label: 'Median relative error' }, { key: 'p25', label: '25th percentile' }, { key: 'p75', label: '75th percentile' }, { key: 'p90', label: '90th percentile' }],
  curveRows, { file: 'loess-span-all-series' });

  // (d) Share of points versus length of time.
  const bins = lengthBins(R.series);
  draws.push(embed($('ls-bin-span'), binBars(bins, 'span', 'Median optimal span')));
  draws.push(embed($('ls-bin-window'), binBars(bins, 'window', 'Median optimal window (d)')));
  const W = R.window.site, WC = R.window.combined;
  $('ls-window-text').textContent = `The optimal span decreased with series length (Spearman ρ = ${W.spanVsLength} single site, ${WC.spanVsLength} combined), `
    + `whereas the optimal window in days changed little (ρ = ${W.windowVsLength} and ${WC.windowVsLength}). `
    + `A single span for all single-site series (best: ${W.bestSpan}) gave a median relative error of ${times(W.spanRel.median)} (90th percentile ${times(W.spanRel.p90)}); `
    + `a single ${W.bestWindow}-day window gave ${times(W.windowRel.median)} (${times(W.windowRel.p90)}) and was lower than the fixed span in ${pct(W.windowBetterShare, 0)} of series. `
    + 'The appropriate degree of smoothing therefore corresponded to a duration rather than a fraction of observations. The dashboard was not changed.';
  dataTable($('ls-bin-table'), [{ key: 'kind', label: 'Series' }, { key: 'bin', label: 'Length' }, { key: 'series', label: 'Series (n)' }, { key: 'span', label: 'Median optimal span' }, { key: 'window', label: 'Median optimal window (d)' }],
    bins, { file: 'loess-span-by-length' });
  const orgRows = kinds.flatMap((k) => R.span[k].byOrganism.map((o) => ({
    kind: KINDS[k], organism: o.organism, series: o.series, days: Math.round(o.days), recommended: o.recommended,
    share: pct(o.inZone[spans.indexOf(o.recommended)], 0), lowest: o.lowestMedian, window: o.bestWindow, cls: o.series < 10 ? 'analysis-few' : '',
  })));
  const orgCols = [{ key: 'kind', label: 'Series' }, { key: 'organism', label: 'Organism' }, { key: 'series', label: 'Series (n)' }, { key: 'days', label: 'Median length (d)' },
    { key: 'recommended', label: 'Span most often within 1 SE' }, { key: 'share', label: 'Proportion' }, { key: 'lowest', label: 'Span with lowest median error' }, { key: 'window', label: 'Optimal window (d)' }];
  $('ls-org-table').innerHTML = `${table(orgCols, orgRows)}<p class="analysis-note">Grey rows: n &lt; 10 series; estimates unreliable.</p><div id="ls-org-csv"></div>`;
  dataTable($('ls-org-csv'), orgCols, orgRows, { file: 'loess-span-by-organism', title: 'Show as data table' });

  // (e) Peaks (simulation) and the latest weeks (revision).
  const sim = R.sim;
  const peakRows = sim.curve.map((p) => ({ kind: KINDS.site, span: p.span, peakDays: p.peakDays, peakHeight: p.peakHeight == null ? null : Math.exp(p.peakHeight) - 1, rmse: p.rmse }));
  const revRows = R.revision.map((p) => ({ kind: KINDS.site, span: p.span, revision: p.median }));
  draws.push(embed($('ls-peak-chart'), kindLines(peakRows, { field: 'peakDays', title: 'Median peak-date error (d)', format: '.0f', current: { site: R.current.site } })));
  draws.push(embed($('ls-rev-chart'), kindLines(revRows, { field: 'revision', title: 'End-point revision (/ series mean)', format: '.0%', current: { site: R.current.site } })));
  const at = (rows, span, f) => rows.find((p) => p.span === span)?.[f];
  const bestPeak = sim.curve.reduce((b, p) => (p.peakDays < b.peakDays ? p : b));
  const wide = sim.curve.filter((p) => p.span >= 0.5).map((p) => p.peakDays);
  const revs = R.revision.map((p) => p.median);
  $('ls-peaks-text').textContent = `In ${sim.series} simulated series (${sim.peaks} peaks) reproducing the sampling dates and noise of SARS-CoV-2, influenza and RSV sites, `
    + `the median peak-date error was smallest at span ${bestPeak.span} (${bestPeak.peakDays} d); it was ${at(peakRows, 0.05, 'peakDays')} d at 0.05 and ${Math.min(...wide)}–${Math.max(...wide)} d at spans ≥0.5. `
    + `Span selection by cross-validation incurred a median excess error of ${pct(sim.cvRegretMedian - 1, 0)} relative to the true optimum (90th percentile ${pct(sim.cvRegretP90 - 1, 0)}). `
    + `After ${R.settings.revisionDays / 7} further weeks of data, the fitted value at the last date changed by a median ${pct(at(revRows, R.current.site, 'revision'), 0)} of the series mean at span ${R.current.site} `
    + `(${pct(Math.min(...revs), 0)}–${pct(Math.max(...revs), 0)} across spans).`;
  dataTable($('ls-peaks-table'), [{ key: 'span', label: 'Span' }, { key: 'peakDays', label: 'Peak-date error (d)' }, { key: 'peakHeight', label: 'Peak-height error (proportion)' },
    { key: 'rmse', label: 'RMSE vs true curve (/ mean)' }, { key: 'revision', label: 'End-point revision (/ mean)' }],
  peakRows.map((p) => ({ ...p, peakHeight: p.peakHeight == null ? null : Number(p.peakHeight.toFixed(3)), revision: at(revRows, p.span, 'revision') })), { file: 'loess-span-peaks' });

  // (e2) Checked against clinical peaks.
  draws.push(clinical($, R, entry));
  if (V) draws.push(viewSection($, V));

  // (f) Benchmarks.
  const benchCols = (k) => [{ key: 'label', label: 'Smoother' }, { key: 'setting', label: 'Optimal setting' }, { key: 'ratio', label: 'Median error vs LOESS' },
    { key: 'share', label: 'Series with ≥10% lower error' }, { key: 'log', label: 'Log-scale error vs LOESS' }, { key: 'rev', label: 'End-point revision' },
    ...(k === 'site' ? [{ key: 'peakDays', label: 'Peak-date error (d, sim.)' }, { key: 'peakHeight', label: 'Peak-height error (sim.)' }] : []), { key: 'verdict', label: 'Met criterion' }];
  const setting = (b) => (b.param === 'span' ? `span ${b.setting}` : b.param.includes('days') ? `${b.setting} days` : `${b.param} ${b.setting}`);
  const benchRows = (k) => R.benchmarks[k].map((b) => ({
    label: b.label, setting: setting(b), ratio: b.method === 'loess2' ? 'reference' : signed(b.medianRatio - 1), share: b.method === 'loess2' ? '–' : pct(b.shareBetter10, 0),
    log: b.method === 'loess2' ? 'reference' : signed(b.medianRatioLog - 1), rev: pct(b.revision, 0),
    peakDays: b.sim?.peakDays, peakHeight: b.sim ? pct(Math.exp(b.sim.peakHeight) - 1, 0) : null,
    verdict: b.method === 'loess2' ? '–' : b.passes ? 'Yes' : 'No', cls: b.passes ? 'analysis-pass' : b.method === 'loess2' ? 'analysis-base' : '',
  }));
  for (const k of kinds) {
    const el = $(`ls-bench-${k}`);
    el.innerHTML = `${table(benchCols(k), benchRows(k))}<div id="ls-bench-${k}-csv"></div>`;
    dataTable($(`ls-bench-${k}-csv`), benchCols(k), benchRows(k), { file: `loess-span-benchmarks-${k}`, title: 'Show as data table' });
  }
  const logB = R.benchmarks.site.find((b) => b.method === 'log');
  $('ls-bench-text').textContent = 'Negative values indicate lower error than LOESS. '
    + (logB ? `LOESS on the log scale reduced log-scale error (${signed(logB.medianRatioLog - 1, 0)}) but increased peak-height error (${pct(Math.exp(logB.sim.peakHeight) - 1, 0)} vs ${pct(Math.exp(R.benchmarks.site[0].sim.peakHeight) - 1, 0)}). ` : '')
    + 'Peak columns: simulation, single sites only.';

  // (g) Methods and limitations.
  const blockRows = R.blocks.site.map((b, i) => ({ block: b.block === 1 ? '1 d (leave-one-date-out)' : `${b.block} d`, site: b.recommended, combined: R.blocks.combined?.[i]?.recommended, regret: pct(sim.blocks[i].regretMedian - 1, 0) }));
  const mode = (counts) => spans[counts.indexOf(Math.max(...counts))];
  const rep = R.replicate;
  const date = new Date(R.dataAsOf).toISOString().slice(0, 10);
  $('ls-method').innerHTML = `
    <p><strong>Data.</strong> All viral load series drawn by the dashboard were frozen on ${date}: each site × organism × gene × unit, and the city (≥2 sites) and province aggregates, as the per-date means plotted on the charts. Series with &lt;${R.settings.minDates} sampling dates or &lt;${R.settings.minNonzero} non-zero values were excluded (n = ${R.counts.series} retained).</p>
    <p><strong>Smoother.</strong> LOESS, degree 2, tricube weights [1], as implemented on the dashboard; the span is the fraction of a series' dates used in each local fit. Fixed windows of ${R.settings.windows[0]}–${R.settings.windows.at(-1)} d were fitted with the same estimator, widened where too few points fell inside.</p>
    <p><strong>Cross-validation.</strong> Dates were grouped into ${R.settings.block}-day blocks, and block <em>b</em> was assigned to fold <em>b</em> mod ${R.settings.folds} [3]. Each fold was withheld in turn and the squared error on withheld dates was summed. Blocks were used because adjacent samples are autocorrelated; leave-one-date-out validation favours undersmoothing.
      Spans with error within 1 SE (across folds) of the series minimum were considered equivalent (one-standard-error rule [2]). The recommended default was the span equivalent to the minimum in the largest proportion of series; its difference from the current default was tested by paired bootstrap over series (2,000 resamples).</p>
    <p><strong>Block-size sensitivity (post hoc).</strong> Recommended span under alternative block sizes, and median excess error of the resulting selection in the simulation:</p>
    ${table([{ key: 'block', label: 'Block' }, { key: 'site', label: KINDS.site }, { key: 'combined', label: KINDS.combined }, { key: 'regret', label: 'Excess error (sim.)' }], blockRows)}
    <p><strong>Alternative smoothers.</strong> LOESS degree 1; robust LOESS (bisquare weights, 3 iterations); LOESS on log(<em>y</em> + <em>c</em>); a penalized (Whittaker) smoother with second differences and λ on a logarithmic grid [4]; and a centred rolling mean. Each was scored on the same folds at its best global setting.</p>
    <p><strong>Simulation.</strong> ${sim.series} single-site series of SARS-CoV-2, influenza A and B and RSV with ≥100 dates were regenerated at their observed dates with known curves (annual waves for influenza and RSV; waves every 3–7 months for SARS-CoV-2), multiplicative noise matching each series (median log SD ${sim.sigmaMedian}; median lag-1 autocorrelation ${sim.rhoMedian}) and occasional spikes. Outcomes were peak-date and peak-height error and the excess error of cross-validated span selection.</p>
    <p><strong>End-point revision.</strong> Every 4 weeks during each series' final year, the fitted value at a date was computed with data to that date and again with ${R.settings.revisionDays} further days; the mean absolute change was expressed as a proportion of the series mean.</p>
    <p><strong>Clinical comparison.</strong> Wastewater peaks were compared with provincial or regional peaks in weekly laboratory test positivity (PHAC Respiratory Virus Detection Surveillance System [5]; 2023-24 to 2025-26). The offset was the wastewater peak date minus the clinical peak date. The primary outcome was the median absolute deviation (MAD) of offsets, with a missing local maximum counted as an unbounded deviation; 95% intervals were obtained by bootstrap over series. Matching rules were specified before comparison (PEAKS.md).</p>
    <p><strong>Secondary selectors (not used).</strong> GCV and AICc, which assume independent errors, most often selected ${mode(R.span.site.gcvCounts)} and ${mode(R.span.site.aiccCounts)} at single sites. In ${rep.series} single-site series with replicate measurements on ≥30 dates, fitting on one replicate and scoring on another selected 0.05 in ${pct(rep.bestCounts[0] / rep.series, 0)}; replicates share sample-level noise and therefore measure analytical precision rather than trend.</p>
    <p><a href="${DIR}series.csv" download>Per-series results (CSV)</a> · <a href="${SOURCE_URL}/blob/main/analysis/loess-span/README.md">Methods and reproduction (README)</a></p>`;
  $('ls-limits-text').innerHTML = `<ul>
    <li>Errors were computed on the original scale, so periods of high concentration carried most weight.</li>
    <li>In short series, the smallest spans fitted each point from 3–4 neighbours, a regime in which the dashboard fit is numerically unstable.</li>
    <li>The primary analysis used whole series. Since 2026-12-21 the viral load chart fits only the visible date range by default (Full-series LOESS off), where a given span corresponds to a shorter duration; Compare sites fits whole series. ${V ? 'The 12-month analysis addressed this post hoc; it covered complete 365-day windows only, not other ranges a viewer may select.' : ''}</li>
    <li>Clinical peaks were province- or region-wide, whereas a sewershed covers one city or part of one; test positivity depends on testing practice, which changed for SARS-CoV-2 after 2022; laboratory methods differed by province.</li>
    <li>Influenza and RSV in the Prairies and Atlantic provinces were compared with regional peaks, as PHAC does not report them by province; the 2022-23 season was not available.</li>
    <li>Data were frozen on ${date}; the analysis is not rerun with the dashboard.</li>
  </ul>`;
  await Promise.all(draws);
}
