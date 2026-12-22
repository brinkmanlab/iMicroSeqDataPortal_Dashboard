// LOESS span analysis, page part (analysis.html?a=loess-span). Every number comes from public/analysis/loess-span/results.json,
// written by analysis/loess-span/run.mjs (method: analysis/loess-span/README.md). Nothing here is computed from live data.
// Browser globals are only touched inside functions, so the pure helpers import fine in Node.
import { PALETTE, OTHER_COLOR, SOURCE_URL, SARS2 } from './config.js';
import { embed, dataTable, getParam, setParams } from './charts.js';
import { getJSON } from './viral.js';
import { define, glossaryList, howTo } from './glossary.js';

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
    `This series has ${s.dates} sampling dates (${s.first} to ${s.last}). Prediction error was lowest at span ${s.best};`,
    one ? 'no other span came within 1 SE of it.' : `${spansText(ranges)} were within 1 SE of the minimum, so the data do not distinguish between them.`,
    `The ${s.kind === 'site' ? 'single-site' : 'combined-series'} default (${cur}) lies ${curIn ? 'within' : 'outside'} this range.`,
  ];
  // Dashboard's curve is unstable when a local fit has 3 or 4 points (README).
  const small = spans.filter((v) => Math.round(v * s.dates) <= 4);
  if (small.length) parts.push(`At span ${small.join(', ')}, each point of the trend is fitted to only ${Math.max(3, Math.round(small[0] * s.dates))} samples, which makes the dashboard's calculation unstable.`);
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
  const head = `${r.virus} (n = ${r.pairs} season peaks, ${r.series} series). Most consistent interval: ${groupText(spans, r.steadyGroup)}; the default, ${current}, is ${r.currentSteady ? 'in' : 'outside'} this group.`;
  const at = c.consistency == null
    ? ` At ${current}, the trend had no peak close enough to the clinical peak in ${pct(c.edge, 0)} of pairs.`
    : ` At ${current}: MAD ${c.consistency} d${ci(c.consistencyCi)}, median interval ${days(c.medianOffset)} d${c.edge ? `, no nearby peak in ${pct(c.edge, 0)} of pairs` : ''}.`;
  return head + at + (w ? ` Most consistent fixed window: ${w.value} d (MAD ${w.consistency} d).` : '');
}

// Sensitivity: whether the default stayed within the 95% interval of the closest span at each assumed lead.
export function leadText(r) {
  const ins = r.byLead.filter((g) => g.currentIn).map((g) => `${-g.lead}`);
  if (ins.length === r.byLead.length) return 'Equivalent at all assumed leads';
  if (!ins.length) return 'Not equivalent at any assumed lead';
  return `Equivalent at ${ins.join(', ')} d only`;
}

// ─── Charts ──────────────────────────────────────────────────────────────────

const base = (height) => ({ width: 'container', height, autosize: { type: 'fit', contains: 'padding' } });
const spanX = { field: 'span', type: 'quantitative', title: 'LOESS span', scale: { domain: [0, 1] }, axis: { values: [0.05, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1], format: '.2~f', labelOverlap: true } };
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
  const rows = spans.map((span, i) => ({ span, rel: s.rel[i], zone: s.inZone[i] ? 'Within 1 SE of lowest error' : 'Outside 1 SE' }));
  const threshold = 1 + s.se;
  const top = Math.max(...s.rel, threshold);
  const log = top > 4;
  const y = { field: 'rel', type: 'quantitative', title: `Prediction error / lowest error${log ? ' (log scale)' : ''}`, scale: log ? { type: 'log' } : { zero: false, nice: true } };
  const zones = zoneRanges(spans, s.inZone).map(([a, b]) => ({ a: a - 0.02, b: b + 0.02 }));
  const cur = current[s.kind];
  return {
    ...base(320),
    description: 'Cross-validated error by LOESS span for the selected series',
    layer: [
      { data: { values: zones }, mark: { type: 'rect', color: PALETTE[0], opacity: 0.1, clip: true }, encoding: { x: { field: 'a', type: 'quantitative', scale: spanX.scale }, x2: { field: 'b' } } },
      { data: { values: [{ t: threshold }] }, mark: { type: 'rule', color: INK, strokeDash: [4, 4] }, encoding: { y: { field: 't', type: 'quantitative' } } },
      { data: { values: [{ t: threshold, span: 1 }] }, mark: { type: 'text', align: 'right', baseline: 'bottom', dy: -3, color: INK, fontSize: 11 }, encoding: { x: { field: 'span', type: 'quantitative' }, y: { field: 't', type: 'quantitative' }, text: { value: 'lowest error + 1 SE' } } },
      { data: { values: [{ span: cur }] }, mark: { type: 'rule', color: INK }, encoding: { x: { field: 'span', type: 'quantitative' } } },
      { data: { values: [{ span: cur }] }, mark: { type: 'text', align: 'left', baseline: 'top', dx: 4, y: 2, color: INK, fontSize: 11 }, encoding: { x: { field: 'span', type: 'quantitative' }, text: { value: `default ${cur}` } } },
      { data: { values: rows }, mark: { type: 'line', color: PALETTE[0] }, encoding: { x: spanX, y } },
      {
        data: { values: rows },
        mark: { type: 'point', filled: true, size: 70 },
        encoding: {
          x: spanX, y,
          color: { field: 'zone', type: 'nominal', title: null, scale: { domain: ['Within 1 SE of lowest error', 'Outside 1 SE'], range: [PALETTE[0], OTHER_COLOR] }, legend: { orient: 'bottom', direction: 'horizontal' } },
          tooltip: [{ field: 'span', title: 'Span' }, { field: 'rel', title: 'Prediction error / lowest error', format: '.3f' }, { field: 'zone', title: '1-SE rule' }],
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
  const x = { ...spanX, scale: { domain: [0, 0.5] }, axis: { values: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5], format: '.2~f', labelOverlap: true } };
  const color = { field: 'virus', type: 'nominal', title: null, scale: { domain: VIRUSES, range: VIRUSES.map((_, i) => PALETTE[i]) }, legend: { orient: 'bottom', direction: 'horizontal' } };
  const y = field === 'consistency'
    ? { field, type: 'quantitative', title: 'MAD of interval (d)' }
    : { field, type: 'quantitative', title: 'Median interval (d)' };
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
          tooltip: [{ field: 'virus', title: 'Virus' }, { field: 'span', title: 'Span' }, { field: 'consistency', title: 'MAD of interval (d)' },
            { field: 'cLo', title: '95% CI, lower' }, { field: 'cHi', title: '95% CI, upper' }, { field: 'medianOffset', title: 'Median interval (d; negative: wastewater first)' },
            { field: 'medianAbs', title: 'Median absolute interval (d)' }, { field: 'edge', title: 'No nearby peak', format: '.0%' }, { field: 'pairs', title: 'Season peaks (n)' }],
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
    + `span ${s.recommended} was most often within 1 SE of the lowest error (${pct(s.recommendedInZone)} of views)`;
  if (s.recommended === cur) return `${head}; the default (${cur}) was retained.`;
  return `${head}, against ${pct(s.currentInZone)} for the default, ${cur}; difference ${pts(s.diff)} percentage points (95% CI ${pts(s.diffCi[0])} to ${pts(s.diffCi[1])}; bootstrap over series)`
    + `${s.tied ? ', not statistically significant' : ''}.`;
}
const viewPick = (V) => {
  const a = V.span.site.tied ? V.current.site : V.span.site.recommended, b = V.span.combined.tied ? V.current.combined : V.span.combined.recommended;
  return a === b ? String(a) : `${a} / ${b}`;
};
const viewTile = (V) => {
  const s = V.span.site, c = V.span.combined;
  return `Trend fitted only to the ${V.settings.viewDays} days on display, as on the viral load chart (post hoc; ${s.views} single-site, ${c.views} combined views). `
    + `Span ${s.recommended} within 1 SE in ${pct(s.recommendedInZone)} vs ${pct(s.currentInZone)} for ${V.current.site} (single site; ${pts(s.diff)} points, 95% CI ${pts(s.diffCi[0])} to ${pts(s.diffCi[1])}); `
    + `${c.recommended} in ${pct(c.recommendedInZone)} vs ${pct(c.currentInZone)} for ${V.current.combined} (combined; ${pts(c.diff)}, ${pts(c.diffCi[0])} to ${pts(c.diffCi[1])}). Defaults not changed.`;
};

async function viewSection($, V) {
  const spans = V.settings.spans, kinds = Object.keys(V.span);
  const rows = kinds.flatMap((k) => V.span[k].curve.map((p) => ({ kind: KINDS[k], span: p.value, inZone: p.inZone, median: p.median, newest: V.span[k].newestInZone[spans.indexOf(p.value)] })));
  const ps = [
    embed($('ls-view-share'), kindLines(rows, { field: 'inZone', title: 'Proportion within 1 SE of lowest error', format: '.0%', current: V.current })),
    embed($('ls-view-median'), kindLines(rows, { field: 'median', title: 'Median relative prediction error', format: '.2f', current: V.current })),
  ];
  const W = V.window.site, WC = V.window.combined;
  const newest = (k) => { const z = V.span[k].newestInZone, m = Math.max(...z); return `${spansText(zoneRanges(spans, z.map((v) => v >= m - 0.02)))} (${pct(m)})`; };
  $('ls-view-text').innerHTML = `<ul>${kinds.map((k) => `<li>${esc(viewSentence(V, k))}</li>`).join('')}</ul>
    <p>When only the most recent view of each series was considered (the view with which the chart opens; ${V.span.site.newestViews} and ${V.span.combined.newestViews} views), the best spans were ${newest('site')} for single sites and ${newest('combined')} for combined series.
    The best single span gave a median relative error of ${times(W.spanRel.median)} (single site, span ${W.bestSpan}) and ${times(WC.spanRel.median)} (combined, ${WC.bestSpan}); the best fixed window, ${W.bestWindow} d, gave ${times(W.windowRel.median)} and ${times(WC.windowRel.median)}.
    Larger spans were favoured here than for whole records because a span is a share of the data: in a 365-day view, span 0.3 covers about ${Math.round(0.3 * 365)} d, which is similar to the 70–112-d windows favoured in the whole-series and clinical analyses.</p>`;
  dataTable($('ls-view-table'), [{ key: 'kind', label: 'Series' }, { key: 'span', label: 'Span' }, { key: 'inZone', label: 'Proportion within 1 SE' }, { key: 'newest', label: 'Proportion within 1 SE, most recent view' }, { key: 'median', label: 'Median relative error' }],
    rows, { file: 'loess-span-12-month', title: 'All spans (data table)' });
  const C = V.clinical;
  $('ls-view-clin-text').innerHTML = `<p>The comparison with clinical peaks was repeated with each trend fitted to 365 days only (${C.pairs} pairs, ${C.series} series). For influenza and RSV, this was the season from late August to late August; for SARS-CoV-2, it was the year centred on the clinical peak.</p>`;
  const cols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, { key: 'pairs', label: 'Season peaks' }, { key: 'best', label: 'Most consistent span' },
    { key: 'group', label: 'Equivalent spans (95% CI)' }, { key: 'inBest', label: 'Default equivalent' }, { key: 'mad', label: 'MAD at default (d)' },
    { key: 'offset', label: 'Median interval at default (d)' }, { key: 'edge', label: 'No nearby peak' }, { key: 'window', label: 'Most consistent window (MAD, d)' }];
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
      + 'The difference arose in 2024-25, when many sites had two influenza A waves. Smaller spans separated them and dated the higher one, whereas a span near 1 merged them into a single peak close to the clinical one. '
      + 'The result therefore reflects the rule of matching one peak per season, not a better representation of the data.</p>');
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
    ? `Default retained. It was among the best-predicting spans (within 1 SE of the lowest error) in ${pct(sp.currentInZone)} of ${R.counts[k]} series, more often than any other span. ${close(sp).replace(/^s/, 'S')} came within 2 percentage points.`
    : `Span ${sp.recommended} was among the best-predicting spans (within 1 SE of the lowest error) in ${pct(sp.recommendedInZone)} of ${R.counts[k]} series, against ${pct(sp.currentInZone)} for ${R.current[k]}; `
      + `difference ${pts(sp.diff)} points (95% CI ${pts(sp.diffCi[0])} to ${pts(sp.diffCi[1])})${sp.tied ? `. The difference was not statistically significant, so the default of ${R.current[k]} was retained` : ''}.`);
  return `<div class="hero-cards analysis-tiles">
    ${tile('Single-site span', pick('site', site), kindSub('site', site))}
    ${tile('Combined-series span', pick('combined', comb), kindSub('combined', comb))}
    ${tile('Smoother', passed.length ? `${esc(passed[0].label)} met criterion` : 'LOESS retained',
      passed.length ? `${esc(passed[0].label)} met the pre-specified replacement criterion.`
        : `No alternative met the pre-specified criterion. The closest, ${esc(alt.label.toLowerCase())}, had a median error ${signed(alt.medianRatio - 1)} relative to LOESS and was ≥10% better in ${pct(alt.shareBetter10, 0)} of series.`)}
    ${tile('Range of equivalent spans', site.zoneWidthMedian,
      `Median width of the range of spans within 1 SE of the lowest error (single sites, n = ${R.counts.site}). Most series are compatible with many spans.`)}
    ${V ? tile('12-month display window', viewPick(V), viewTile(V)) : ''}
  </div>`;
}

// Results paragraph of the abstract.
export function abstractResults(R, V = null) {
  const one = (k) => {
    const sp = R.span[k], cur = R.current[k], who = k === 'site' ? 'single sites' : 'combined series';
    return sp.recommended === cur ? `For ${who}, the default span (${cur}) was within 1 SE of the lowest error in ${pct(sp.currentInZone)} of series, more often than any other span.`
      : `For ${who}, span ${sp.recommended} was within 1 SE of the lowest error in ${pct(sp.recommendedInZone)} of series, against ${pct(sp.currentInZone)} for the default (${cur})${sp.tied ? '; the difference was not statistically significant' : ''}.`;
  };
  const W = R.window.site, passed = Object.values(R.benchmarks).flat().filter((b) => b.passes);
  return `${one('site')} ${one('combined')} Neighbouring spans were rarely distinguishable. The best span became smaller as records became longer (Spearman ρ = ${W.spanVsLength} at single sites), whereas the best window in days changed little (ρ = ${W.windowVsLength}). ${passed.length ? `${passed[0].label} met the pre-specified criterion for replacing LOESS.` : 'No alternative smoother met the pre-specified criterion for replacing LOESS.'}${V ? ` When trends were fitted to ${V.settings.viewDays} days only, span ${V.span.site.recommended} was equivalent to the best in ${pct(V.span.site.recommendedInZone)} of single-site views, against ${pct(V.span.site.currentInZone)} for the default; for combined series, the figures were ${pct(V.span.combined.recommendedInZone)} (span ${V.span.combined.recommended}) and ${pct(V.span.combined.currentInZone)}.` : ''}`.replace(/ρ = -/g, 'ρ = −');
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
    ${howTo}
  </header>
  ${section('ls-summary', 'Abstract', '', `
    <div class="analysis-text">
      <p><strong>Background.</strong> Virus concentrations in wastewater vary strongly from one sample to the next. The dashboard therefore draws a LOESS trend line through them. Its smoothness is set by the span: a small span follows every fluctuation, and a large span can erase real waves.</p>
      <p><strong>Objective.</strong> To choose the span by how well the trend predicts samples it has not seen, rather than by eye, and to test whether another smoother performs better.</p>
      <p><strong>Methods.</strong> Each series was fitted with ${S.spans.length} spans (${S.spans[0]} to ${S.spans.at(-1)}) and ${S.windows.length} fixed windows (${S.windows[0]} to ${S.windows.at(-1)} d). Prediction error was estimated by cross-validation: blocks of ${S.block} days were hidden in turn and predicted from the rest. Spans whose error was within 1 SE of the lowest were considered equivalent. Peak dates were checked in ${R.sim.series} simulated series with known peaks and against the peaks of provincial laboratory test positivity (Public Health Agency of Canada, PHAC; 2023-24 to 2025-26).${V ? ` Post hoc, the analysis was repeated with trends fitted to ${V.settings.viewDays} days only, as the viral load chart does by default.` : ''}</p>
      <p><strong>Results.</strong> ${abstractResults(R, V)}</p>
      <p><strong>Conclusions.</strong> For whole records, the default spans predicted about as well as any other, and LOESS was retained. ${V ? 'For 12-month views, larger spans predicted better; the defaults were not changed. ' : ''}The best amount of smoothing corresponded to a number of days rather than to a share of the samples. Whether these trends date epidemic waves accurately is a separate question, addressed in the <a href="?a=wave-characteristics">analysis of wave characteristics</a>, which recommends a fixed window for that purpose.</p>
    </div>
    ${tiles(R, V)}`)}
  ${section('ls-how', 'Methods', '', '<div class="analysis-method" id="ls-method"></div>')}
  ${section('ls-site', 'Prediction error by span: individual series', 'Cross-validation error of each span, divided by the lowest error in the series: 1 is the best span, 1.1 is 10% worse. Shaded spans are equivalent to the best (within 1 SE).', `
    <div class="axis-selects analysis-controls">
      <label class="field-select"><span class="label">Organism</span><select id="ls-organism"></select></label>
      <label class="field-select analysis-series-select"><span class="label">Series</span><select id="ls-series"></select></label>
    </div>
    <div id="ls-site-chart" class="analysis-chart"></div>
    <p class="analysis-text" id="ls-site-text" role="status"></p>
    <div id="ls-site-table"></div>`)}
  ${section('ls-all', 'Prediction error by span: all series', 'Left: proportion of series in which each span was equivalent to the best (within 1 SE); higher is better. Right: median error relative to the lowest error of any smoother on the same series; lower is better.', `
    <div class="analysis-pair">
      <div id="ls-share-chart" class="analysis-chart"></div>
      <div id="ls-median-chart" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-all-text"></p>
    <div id="ls-all-table"></div>`)}
  ${section('ls-window', 'Span as a fraction of observations versus a fixed window in days', '', `
    <div class="analysis-text"><p>A span is a share of the samples. At span 0.2, each point of the trend uses the nearest 20% of sampling dates. In a series covering one year, this is about ten weeks; in a series covering five years, it is about one year. A fixed window sets the number of days directly and is the same for both. If the ideal amount of smoothing is a share of the samples, the best span should be the same in short and long series. If it is a duration, the best window should be the same instead.</p></div>
    <div class="analysis-pair">
      <div id="ls-bin-span" class="analysis-chart"></div>
      <div id="ls-bin-window" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-window-text"></p>
    <div id="ls-bin-table"></div>
    <h3 class="analysis-h3">By organism</h3>
    <div id="ls-org-table"></div>`)}
  ${section('ls-peaks', 'Peak timing in simulated series and end-point revision', 'Left: error in peak date in simulated series, where the true peak is known. Right: change in the last value of the trend after 4 further weeks of data. Lower is better in both.', `
    <div class="analysis-pair">
      <div id="ls-peak-chart" class="analysis-chart"></div>
      <div id="ls-rev-chart" class="analysis-chart"></div>
    </div>
    <p class="analysis-text" id="ls-peaks-text"></p>
    <div id="ls-peaks-table"></div>`)}
  ${section('ls-clinical', 'Agreement with clinical laboratory peaks', '', `
    <div class="analysis-text"><p>If a trend dates peaks well, the interval between the wastewater peak and the peak in clinical laboratory tests should be similar from site to site and season to season. The interval itself need not be zero, because wastewater may rise before or after clinical testing. The main outcome was therefore how much the interval varied (its MAD, in days), not its size. Lower values are more consistent. A gap in a line means that the trend had no peak near the clinical one in at least half of the pairs.</p></div>
    <div class="analysis-pair">
      <div id="ls-clin-site" class="analysis-chart"></div>
      <div id="ls-clin-combined" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-clin-text"></div>
    <div id="ls-clin-table"></div>
    <h3 class="analysis-h3">Median interval by span</h3>
    <div class="analysis-pair">
      <div id="ls-clin-off-site" class="analysis-chart"></div>
      <div id="ls-clin-off-combined" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-clin-off-text"></div>
    <h3 class="analysis-h3">Effect of assuming that wastewater leads</h3>
    <div class="analysis-text" id="ls-clin-lead-text"></div>
    <div id="ls-clin-lead-table"></div>
    <div id="ls-clin-pairs"></div>`)}
  ${V ? section('ls-view', `Trends fitted to ${V.settings.viewDays / 365 === 1 ? '12 months' : `${V.settings.viewDays} days`} of data only`, '', `
    <div class="analysis-text"><p>The viral load chart fits its trend only to the dates on display, 12 months by default, unless Full-series LOESS is on. The analysis was therefore repeated post hoc on such views. Each series was cut into consecutive ${V.settings.viewDays}-day views ending at its last date, and each view was treated as a separate series. Cross-validation and the one-standard-error rule were applied as above.</p></div>
    <div class="analysis-pair">
      <div id="ls-view-share" class="analysis-chart"></div>
      <div id="ls-view-median" class="analysis-chart"></div>
    </div>
    <div class="analysis-text" id="ls-view-text"></div>
    <div id="ls-view-table"></div>
    <h3 class="analysis-h3">Agreement with clinical laboratory peaks, 12-month fits</h3>
    <div class="analysis-text" id="ls-view-clin-text"></div>
    <div id="ls-view-clin-table"></div>`) : ''}
  ${section('ls-bench', 'Alternative smoothers', `Each smoother at the single setting that worked best across all series, compared with LOESS (degree 2) at its best span. Pre-specified criterion for replacing LOESS: prediction error ≥${pct(S.switchGain, 0)} lower in >${pct(S.switchShare, 0)} of series, without loss of peak accuracy.`, `
    <h3 class="analysis-h3">${KINDS.site}</h3><div id="ls-bench-site"></div>
    <h3 class="analysis-h3">${KINDS.combined}</h3><div id="ls-bench-combined"></div>
    <p class="analysis-text" id="ls-bench-text"></p>`)}
  ${section('ls-limits', 'Limitations', '', '<div class="analysis-text" id="ls-limits-text"></div>')}
  ${section('ls-refs', 'References', '', `<ol class="analysis-text analysis-refs">${REFERENCES.map((r) => `<li>${esc(r)}</li>`).join('')}</ol>`)}
  ${section('ls-glossary', 'Glossary', '', '<div id="ls-glossary-list"></div>')}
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
    <p>The interval is the wastewater peak date minus the clinical peak date; negative values mean that wastewater peaked first. Rules for pairing peaks: <a href="${SOURCE_URL}/blob/main/analysis/loess-span/PEAKS.md">PEAKS.md</a>.</p>`;
  const cols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, { key: 'pairs', label: 'Season peaks' }, { key: 'series', label: 'Series' },
    { key: 'best', label: 'Most consistent span' }, { key: 'group', label: 'Equivalent spans (95% CI)' }, { key: 'inBest', label: 'Default equivalent' },
    { key: 'spread', label: 'MAD at default (d)' }, { key: 'offset', label: 'Median interval at default (d)' }, { key: 'edge', label: 'No nearby peak' }, { key: 'window', label: 'Most consistent window (MAD, d)' }];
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
    { key: 'medianOffset', label: 'Median interval (d)' }, { key: 'medianAbs', label: 'Median |interval| (d)' }, { key: 'lead7', label: 'Median |interval + 7| (d)' }, { key: 'lead14', label: 'Median |interval + 14| (d)' },
    { key: 'lead21', label: 'Median |interval + 21| (d)' }, { key: 'near', label: 'Within 14 d' }, { key: 'edge', label: 'No nearby peak' }, { key: 'pairs', label: 'Season peaks (n)' }],
  [...clinicalRows(P, 'site'), ...clinicalRows(P, 'combined')], { file: 'loess-span-clinical', title: 'All spans (data table)' });
  // (c) How the median offset moves with the span, among the spans most series could use (0.05 to 0.3).
  const offsets = (r) => r.rows.filter((x) => x.type === 'span' && x.value <= 0.3).map((x) => x.medianOffset);
  const spread = () => Math.max(...P.results.filter((r) => r.virus !== 'All' && r.virus !== 'SARS-CoV-2').map((r) => Math.max(...offsets(r)) - Math.min(...offsets(r))));
  const move = (r) => {
    const v = r.rows.filter((x) => x.type === 'span' && x.value <= 0.3).map((x) => x.medianOffset);
    const d = (n) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : '0');
    return `${d(Math.min(...v))} to ${d(Math.max(...v))}`;
  };
  $('ls-clin-off-text').innerHTML = `<p>If smoothing itself moved the peaks, the median interval would shift steadily as the span increased. Its range over spans 0.05–0.3 was (single site; combined):</p><ul>${viruses('site').map((r) => {
    const k = viruses('combined').find((x) => x.virus === r.virus);
    return `<li>${esc(r.virus)}: ${move(r)} d; ${k ? move(k) : '–'} d.</li>`;
  }).join('')}</ul><p>For influenza and RSV, the median interval varied by ≤${spread()} d over this range and without a steady direction, so it was not produced by the smoothing. For SARS-CoV-2, it increased with the span, because larger spans no longer separate individual waves.</p>`;
  // (b) Sensitivity to an expected lead.
  $('ls-clin-lead-text').innerHTML = '<p>Wastewater may peak before clinical tests do, by an unknown number of days <em>L</em>. The table gives the span whose wastewater peaks came closest to <em>L</em> days before the clinical peak, for <em>L</em> = 0, 7, 14 and 21 d. A conclusion that holds for every <em>L</em> does not depend on the assumed lead.</p>';
  const leadCols = [{ key: 'kind', label: 'Series' }, { key: 'virus', label: 'Virus' }, ...[0, 1, 2, 3].map((k) => ({ key: `l${k}`, label: ['L = 0 d', 'L = 7 d', 'L = 14 d', 'L = 21 d'][k] })), { key: 'note', label: 'Default' }];
  $('ls-clin-lead-table').innerHTML = table(leadCols, P.results.filter((r) => r.virus !== 'All').map((r) => ({
    kind: KINDS[r.kind], virus: r.virus, ...Object.fromEntries(r.byLead.map((g, k) => [`l${k}`, `${g.best}${g.currentIn ? '' : ' *'}`])),
    note: leadText(r), cls: r.byLead.every((g) => g.currentIn) ? '' : 'analysis-flag',
  }))) + '<p class="analysis-text">* The default was worse than this span (outside its 95% CI).</p>';
  dataTable($('ls-clin-pairs'), [{ key: 'kind', label: 'Series' }, { key: 'label', label: 'Place' }, { key: 'virus', label: 'Virus' }, { key: 'gene', label: 'Gene' }, { key: 'unit', label: 'Unit' },
    { key: 'geo', label: 'Clinical geography' }, { key: 'season', label: 'Season' }, { key: 'clinical', label: 'Clinical peak' }, { key: 'offset', label: 'Interval at default (d)' }],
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
      + ` The best fixed window was ${s.bestWindow} d.`;
    define($('ls-site'));
    dataTable($('ls-site-table'), [{ key: 'span', label: 'Span' }, { key: 'rel', label: 'Prediction error / lowest error' }, { key: 'zone', label: 'Within 1 SE of lowest error' }],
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
  draws.push(embed($('ls-share-chart'), kindLines(curveRows, { field: 'inZone', title: 'Proportion within 1 SE of lowest error', format: '.0%', current: R.current })));
  draws.push(embed($('ls-median-chart'), kindLines(curveRows, { field: 'median', title: 'Median relative prediction error', format: '.2f', current: R.current })));
  $('ls-all-text').textContent = kinds.map((k) => {
    const sp = R.span[k];
    const near = zoneRanges(spans, sp.curve.map((p) => p.inZone >= sp.recommendedInZone - 0.02));
    const one = near.length === 1 && near[0][0] === near[0][1];
    return `${KINDS[k]} (n = ${R.counts[k]}): span ${sp.recommended} was most often equivalent to the best (${pct(sp.recommendedInZone)} of series)`
      + `${one ? '' : `, and ${spansText(near)} came within 2 percentage points`}. The median error was lowest at span ${sp.lowestMedian}.`;
  }).join(' ') + ' At single sites, the curves are flat around the best point, so the exact choice within this range matters little. For combined series, spans above 0.1 performed worse.';
  dataTable($('ls-all-table'), [{ key: 'kind', label: 'Series' }, { key: 'span', label: 'Span' }, { key: 'inZone', label: 'Proportion within 1 SE' },
    { key: 'median', label: 'Median relative error' }, { key: 'p25', label: '25th percentile' }, { key: 'p75', label: '75th percentile' }, { key: 'p90', label: '90th percentile' }],
  curveRows, { file: 'loess-span-all-series' });

  // (d) Share of points versus length of time.
  const bins = lengthBins(R.series);
  draws.push(embed($('ls-bin-span'), binBars(bins, 'span', 'Median best span')));
  draws.push(embed($('ls-bin-window'), binBars(bins, 'window', 'Median best window (d)')));
  const W = R.window.site, WC = R.window.combined;
  $('ls-window-text').textContent = `The best span decreased as series became longer (Spearman ρ = ${W.spanVsLength} for single sites, ${WC.spanVsLength} for combined series), `
    + `whereas the best window in days changed little (ρ = ${W.windowVsLength} and ${WC.windowVsLength}). `
    + `When one setting had to serve all single-site series, the best span (${W.bestSpan}) gave a median error of ${times(W.spanRel.median)} the lowest attainable (90th percentile ${times(W.spanRel.p90)}), `
    + `and the best window (${W.bestWindow} d) gave ${times(W.windowRel.median)} (${times(W.windowRel.p90)}); the window was better in ${pct(W.windowBetterShare, 0)} of series. `
    + 'The ideal amount of smoothing was therefore closer to a duration than to a share of the samples. The dashboard was not changed.';
  dataTable($('ls-bin-table'), [{ key: 'kind', label: 'Series' }, { key: 'bin', label: 'Length' }, { key: 'series', label: 'Series (n)' }, { key: 'span', label: 'Median best span' }, { key: 'window', label: 'Median best window (d)' }],
    bins, { file: 'loess-span-by-length' });
  const orgRows = kinds.flatMap((k) => R.span[k].byOrganism.map((o) => ({
    kind: KINDS[k], organism: o.organism, series: o.series, days: Math.round(o.days), recommended: o.recommended,
    share: pct(o.inZone[spans.indexOf(o.recommended)], 0), lowest: o.lowestMedian, window: o.bestWindow, cls: o.series < 10 ? 'analysis-few' : '',
  })));
  const orgCols = [{ key: 'kind', label: 'Series' }, { key: 'organism', label: 'Organism' }, { key: 'series', label: 'Series (n)' }, { key: 'days', label: 'Median length (d)' },
    { key: 'recommended', label: 'Span most often within 1 SE' }, { key: 'share', label: 'Proportion' }, { key: 'lowest', label: 'Span with lowest median error' }, { key: 'window', label: 'Best window (d)' }];
  $('ls-org-table').innerHTML = `${table(orgCols, orgRows)}<p class="analysis-note">Grey rows: fewer than 10 series; estimates unreliable.</p><div id="ls-org-csv"></div>`;
  dataTable($('ls-org-csv'), orgCols, orgRows, { file: 'loess-span-by-organism', title: 'Show as data table' });

  // (e) Peaks (simulation) and the latest weeks (revision).
  const sim = R.sim;
  const peakRows = sim.curve.map((p) => ({ kind: KINDS.site, span: p.span, peakDays: p.peakDays, peakHeight: p.peakHeight == null ? null : Math.exp(p.peakHeight) - 1, rmse: p.rmse }));
  const revRows = R.revision.map((p) => ({ kind: KINDS.site, span: p.span, revision: p.median }));
  draws.push(embed($('ls-peak-chart'), kindLines(peakRows, { field: 'peakDays', title: 'Median peak-date error (d)', format: '.0f', current: { site: R.current.site } })));
  draws.push(embed($('ls-rev-chart'), kindLines(revRows, { field: 'revision', title: 'Change in last value (/ series mean)', format: '.0%', current: { site: R.current.site } })));
  const at = (rows, span, f) => rows.find((p) => p.span === span)?.[f];
  const bestPeak = sim.curve.reduce((b, p) => (p.peakDays < b.peakDays ? p : b));
  const wide = sim.curve.filter((p) => p.span >= 0.5).map((p) => p.peakDays);
  const revs = R.revision.map((p) => p.median);
  $('ls-peaks-text').textContent = `The ${sim.series} simulated series (${sim.peaks} peaks) had the sampling dates and noise of real SARS-CoV-2, influenza and RSV series. `
    + `The median peak-date error was smallest at span ${bestPeak.span} (${bestPeak.peakDays} d). It was ${at(peakRows, 0.05, 'peakDays')} d at span 0.05, where noise displaces the peak, and ${Math.min(...wide)}–${Math.max(...wide)} d at spans ≥0.5, where neighbouring waves merge. `
    + `Choosing the span by cross-validation gave trends whose error was a median ${pct(sim.cvRegretMedian - 1, 0)} above that of the truly best span (90th percentile ${pct(sim.cvRegretP90 - 1, 0)}), which supports its use here. `
    + `The end of a trend is provisional, because it is fitted without later samples: after ${R.settings.revisionDays / 7} further weeks of data, the last value changed by a median ${pct(at(revRows, R.current.site, 'revision'), 0)} of the series mean at span ${R.current.site} `
    + `(${pct(Math.min(...revs), 0)}–${pct(Math.max(...revs), 0)} across spans).`;
  dataTable($('ls-peaks-table'), [{ key: 'span', label: 'Span' }, { key: 'peakDays', label: 'Peak-date error (d)' }, { key: 'peakHeight', label: 'Peak-height error (proportion)' },
    { key: 'rmse', label: 'RMSE vs true curve (/ mean)' }, { key: 'revision', label: 'End-point revision (/ mean)' }],
  peakRows.map((p) => ({ ...p, peakHeight: p.peakHeight == null ? null : Number(p.peakHeight.toFixed(3)), revision: at(revRows, p.span, 'revision') })), { file: 'loess-span-peaks' });

  // (e2) Checked against clinical peaks.
  draws.push(clinical($, R, entry));
  if (V) draws.push(viewSection($, V));

  // (f) Benchmarks.
  const benchCols = (k) => [{ key: 'label', label: 'Smoother' }, { key: 'setting', label: 'Best setting' }, { key: 'ratio', label: 'Median error vs LOESS' },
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
  $('ls-bench-text').textContent = 'Negative percentages mean a lower error than LOESS. '
    + (logB ? `LOESS on the log scale predicted ratios better (log-scale error ${signed(logB.medianRatioLog - 1, 0)}) but estimated peak heights less accurately (error ${pct(Math.exp(logB.sim.peakHeight) - 1, 0)}, against ${pct(Math.exp(R.benchmarks.site[0].sim.peakHeight) - 1, 0)}). ` : '')
    + 'Peak columns come from the simulation and cover single sites only.';

  // (g) Methods and limitations.
  const blockRows = R.blocks.site.map((b, i) => ({ block: b.block === 1 ? '1 d (leave-one-date-out)' : `${b.block} d`, site: b.recommended, combined: R.blocks.combined?.[i]?.recommended, regret: pct(sim.blocks[i].regretMedian - 1, 0) }));
  const mode = (counts) => spans[counts.indexOf(Math.max(...counts))];
  const rep = R.replicate;
  const date = new Date(R.dataAsOf).toISOString().slice(0, 10);
  $('ls-method').innerHTML = `
    <p><strong>Data.</strong> All viral load series drawn by the dashboard were copied on ${date} and not updated afterwards. A series was one combination of site, organism, gene and unit; cities with ≥2 sites and provinces were included as combined series. Values were the means per sampling date shown on the charts. Series with &lt;${R.settings.minDates} sampling dates or &lt;${R.settings.minNonzero} non-zero values were excluded (n = ${R.counts.series} retained).</p>
    <p><strong>Smoother.</strong> The dashboard's own LOESS was used, with degree 2 and tricube weights [1]. The span is the share of a series' dates used to fit each point. Fixed windows of ${R.settings.windows[0]}–${R.settings.windows.at(-1)} d were fitted in the same way and widened where they contained too few samples.</p>
    <p><strong>Cross-validation.</strong> Each series was cut into ${R.settings.block}-day blocks, which were dealt in turn into ${R.settings.folds} groups (folds) [3]. One fold at a time was hidden, the trend was fitted to the other ${R.settings.folds - 1}, and its squared error on the hidden dates was added up. Whole blocks were hidden because neighbouring samples are autocorrelated: a single hidden sample is predicted best by copying its neighbours, so leave-one-date-out validation favours undersmoothing.</p>
    <p><strong>Choice of the span.</strong> Spans with an error within 1 SE (calculated across folds) of the lowest in a series were considered equivalent (one-standard-error rule [2]). The recommended default was the span that was equivalent to the best in the largest proportion of series. Its difference from the current default was tested by bootstrap over series (2,000 resamples).</p>
    <p><strong>Effect of block size (post hoc).</strong> The table gives the recommended span for other block sizes, and how much worse than the truly best span the selected spans were in the simulation (median excess error).</p>
    ${table([{ key: 'block', label: 'Block' }, { key: 'site', label: KINDS.site }, { key: 'combined', label: KINDS.combined }, { key: 'regret', label: 'Excess error (sim.)' }], blockRows)}
    <p><strong>Alternative smoothers.</strong> Five were tested: LOESS of degree 1; robust LOESS (bisquare weights, 3 iterations); LOESS on the log scale, log(<em>y</em> + <em>c</em>), where the small constant <em>c</em> allows for zeros; a penalized (Whittaker) smoother [4], with a penalty λ on its second differences; and a centred rolling mean. Each was scored on the same folds, at the single setting that worked best across all series.</p>
    <p><strong>Simulation.</strong> The true trend of a real series is unknown, so series with known trends were generated. For each of ${sim.series} single-site series of SARS-CoV-2, influenza A and B and RSV with ≥100 dates, the real sampling dates were kept and the values were replaced by a known curve: one wave per year for influenza and RSV, and one every 3–7 months for SARS-CoV-2. Noise that multiplies the true value was added at the level observed in each series (median SD on the log scale ${sim.sigmaMedian}; median autocorrelation between successive samples ${sim.rhoMedian}), with occasional spikes. The outcomes were the errors in peak date and peak height, and how close cross-validation came to the truly best span.</p>
    <p><strong>End-point revision.</strong> Every 4 weeks during the final year of each series, the trend value at a date was calculated twice: with data up to that date, and with ${R.settings.revisionDays} further days. The mean absolute change was expressed as a proportion of the series mean.</p>
    <p><strong>Clinical comparison.</strong> Wastewater peaks were compared with provincial or regional peaks in weekly laboratory test positivity (PHAC Respiratory Virus Detection Surveillance System [5]; 2023-24 to 2025-26). The interval was the wastewater peak date minus the clinical peak date, and the primary outcome was its MAD across pairs. Where the trend had no peak near the clinical one, the deviation was counted as infinitely large, so that missed peaks could not improve the score. The 95% intervals were obtained by bootstrap over series. The rules for pairing peaks were pre-specified (PEAKS.md).</p>
    <p><strong>Secondary selectors (not used).</strong> Two other ways to choose a span were examined and rejected. GCV and AICc, which assume independent errors, most often selected spans ${mode(R.span.site.gcvCounts)} and ${mode(R.span.site.aiccCounts)} at single sites. In ${rep.series} single-site series with repeated measurements of the same sample on ≥30 dates, fitting one measurement and predicting the other selected span 0.05 in ${pct(rep.bestCounts[0] / rep.series, 0)}. Repeated measurements share the noise of their sample, so they show the precision of the laboratory rather than the trend.</p>
    <p><a href="${DIR}series.csv" download>Per-series results (CSV)</a> · <a href="${SOURCE_URL}/blob/main/analysis/loess-span/README.md">Methods and reproduction (README)</a></p>`;
  $('ls-limits-text').innerHTML = `<ul>
    <li>Prediction error does not measure whether peaks, onsets or durations are correct. Accuracy in dating waves was assessed in the later <a href="?a=wave-characteristics">analysis of wave characteristics</a>.</li>
    <li>Errors were calculated on the original scale, so periods of high concentration carried most weight.</li>
    <li>In short series, the smallest spans fitted each point to only 3–4 samples, which makes the dashboard's calculation unstable.</li>
    <li>The primary analysis used whole series. Since 2026-12-21 the viral load chart fits only the visible date range by default (Full-series LOESS off), where the same span covers fewer days; Compare sites fits whole series. ${V ? 'The 12-month analysis addressed this post hoc; it covered complete 365-day views only, not other date ranges that may be selected.' : ''}</li>
    <li>Clinical peaks were province- or region-wide, whereas a sewershed covers one city or part of one; test positivity depends on testing practice, which changed for SARS-CoV-2 after 2022; laboratory methods differed by province.</li>
    <li>Influenza and RSV in the Prairies and Atlantic provinces were compared with regional peaks, as PHAC does not report them by province; the 2022-23 season was not available.</li>
    <li>The data are a copy made on ${date}; the analysis is not rerun when the dashboard is updated.</li>
  </ul>`;
  await Promise.all(draws);
  define(rootEl);
  glossaryList(rootEl, $('ls-glossary-list'));
}
