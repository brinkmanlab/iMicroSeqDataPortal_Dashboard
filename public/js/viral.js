// Viral loads (RT-PCR): mean per date ± SEM, LOESS trend, optional PMMoV normalisation.
// Data comes from the nightly build in public/data/viral/ (scripts/build-viral-loads.mjs).
// Browser globals are only touched inside functions, so the pure helpers import fine in Node.
import {
  SARS2, PMMOV, LOESS_SPAN, LOESS_SPAN_AREA, LOESS_SPAN_MIN, LOESS_SPAN_MAX, VIRAL_ASSAY, VIRAL_UNIT, ACTIVE_DAYS, HISTORIC_SUFFIX, COMPARE_SITES,
  COMPARE_MAX_SITES, WAVE_WINDOW, WAVE_WINDOW_MIN, WAVE_WINDOW_MAX,
} from './config.js';
import { windowTrend, wavePeaks, parseWindow, EDGE_DAYS } from './waves.js';
import { meanSem, mergeStat, trimBrackets, viralOrganism, BLANK, blankName } from './rules.js';
import { gql, and, or, isIn, dateRange } from './api.js';
import {
  embed, colorScale, panel, failed, dataTable, getParam, setParams, linkTo, fmt, LINK_LINE, LINK_COL,
} from './charts.js';

export const BASE = 'data/viral/';
export const ALL = 'All';
const TREND = 'Trend';
const LOESS_DEGREE = 2;
const DEFAULT_ORGANISMS = ['Influenza A virus', SARS2];
export const PRESETS = [['3m', 3], ['6m', 6], ['12m', 12], ['All', 0]];

export const label = (v) => (v === BLANK || v === '' ? 'Not Provided' : v);
const byName = (a, b) => (a === BLANK) - (b === BLANK) || a.localeCompare(b);

// ─── LOESS (same algorithm and fallbacks as the previous app.js) ─────────────

function solve3(M, v) {
  const a = M[0][0], b = M[0][1], c = M[0][2];
  const d = M[1][0], e = M[1][1], f = M[1][2];
  const g = M[2][0], h = M[2][1], i = M[2][2];
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-12) return null;
  const v0 = v[0], v1 = v[1], v2 = v[2];
  return [
    (v0 * (e * i - f * h) - b * (v1 * i - v2 * f) + c * (v1 * h - v2 * e)) / det,
    (a * (v1 * i - v2 * f) - v0 * (d * i - f * g) + c * (v2 * d - v1 * g)) / det,
    (a * (e * v2 - v1 * h) - b * (d * v2 - v1 * g) + v0 * (d * h - e * g)) / det,
  ];
}

// Tricube LOESS at x[i]: q = max(degree+1, round(span*n)) nearest neighbours, weighted local polynomial.
function loessAt(x, y, i, span, degree) {
  const n = x.length;
  if (n === 0 || !Number.isFinite(y[i])) return y[i];
  const minPts = degree + 1;
  const q = Math.max(minPts, Math.min(n, Math.round(span * n)));
  if (n < minPts) return y[i];

  const distIdx = [];
  for (let j = 0; j < n; j++) distIdx.push({ j, d: Math.abs(x[j] - x[i]) });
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
  const beta = solve3(A, b);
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

export function loess(x, y, span = LOESS_SPAN, degree = LOESS_DEGREE) {
  return x.map((_, i) => loessAt(x, y, i, span, degree));
}

// Span typed by the viewer -> a number within [LOESS_SPAN_MIN, LOESS_SPAN_MAX], or null (not a number: use the default).
export function parseSpan(v) {
  const n = v == null || String(v).trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(LOESS_SPAN_MAX, Math.max(LOESS_SPAN_MIN, n)) : null;
}

// rows sorted by date -> rows with valueSmooth. fitRows (default: rows) is what the curve is fitted on.
// Loads can't be negative, so the trend is clamped at 0 (a quadratic fit can undershoot after a steep drop).
export function withTrend(rows, fitRows = rows, span = LOESS_SPAN) {
  const xs = fitRows.map((r) => Date.parse(r.date));
  const x = xs.some((v) => !Number.isFinite(v)) ? fitRows.map((_, i) => i) : xs;
  const fit = loess(x, fitRows.map((r) => r.value), span);
  const byDate = new Map(fitRows.map((r, i) => [r.date, Number.isFinite(fit[i]) ? fit[i] : r.value]));
  return rows.map((r) => ({ ...r, valueSmooth: Math.max(0, byDate.get(r.date) ?? r.value), lineType: TREND }));
}

// ─── Series from the build files ─────────────────────────────────────────────

const genesFor = (file, organism, gene) => (gene === ALL ? Object.keys(file[organism] || {}) : [gene]);

// Site file: raw values per date; genes pooled when gene = All. -> rows sorted by date.
export function siteSeries(file, organism, gene, unit, norm) {
  const byDate = new Map();
  for (const g of genesFor(file, organism, gene)) {
    const leaf = file[organism]?.[g]?.[unit];
    const vals = leaf && (norm ? leaf.r : leaf.v);
    if (!vals) continue;
    leaf.d.forEach((d, i) => {
      if (!vals[i].length) return;
      if (!byDate.has(d)) byDate.set(d, []);
      byDate.get(d).push(...vals[i]);
    });
  }
  return [...byDate.keys()].sort().map((date) => {
    const vals = byDate.get(date);
    const n = vals.length;
    const value = vals.reduce((a, b) => a + b, 0) / n;
    const variance = n > 1 ? vals.reduce((s, v) => s + (v - value) ** 2, 0) / (n - 1) : 0;
    const sem = Math.sqrt(variance) / Math.sqrt(n);
    const valuesList = vals.map((v) => (norm || Number.isInteger(v) ? String(v) : v.toFixed(4))).join(', ');
    return { date, value, sem, n, errorLow: value - sem, errorHigh: value + sem, valuesList };
  });
}

// City/province file: [n, sum, sumsq] per date, merged across genes when gene = All.
export function statSeries(file, organism, gene, unit, norm) {
  const byDate = new Map();
  for (const g of genesFor(file, organism, gene)) {
    const leaf = file[organism]?.[g]?.[unit];
    const stats = leaf && (norm ? leaf.r : leaf.v);
    if (!stats) continue;
    leaf.d.forEach((d, i) => {
      if (!stats[i] || !stats[i][0]) return;
      if (!byDate.has(d)) byDate.set(d, [0, 0, 0]);
      mergeStat(byDate.get(d), stats[i]);
    });
  }
  return [...byDate.keys()].sort().map((date) => {
    const { n, mean, sem } = meanSem(byDate.get(date));
    return { date, value: mean, sem, n, errorLow: mean - sem, errorHigh: mean + sem };
  });
}

export function hasRatio(file, organism, gene, unit) {
  return genesFor(file, organism, gene).some((g) => file[organism]?.[g]?.[unit]?.r);
}

// The file's unit with the most dates for this organism and gene (All: genes pooled), or null (no data).
// Viral loads: a site's unit when the one chosen isn't there. Compare sites: each site's unit.
export function bestUnit(file, organism, gene) {
  const dates = {};
  for (const g of genesFor(file, organism, gene)) {
    for (const [u, leaf] of Object.entries(file[organism]?.[g] || {})) dates[u] = (dates[u] || 0) + leaf.d.length;
  }
  return Object.keys(dates).sort((a, b) => dates[b] - dates[a] || a.localeCompare(b))[0] ?? null;
}

// First date within the last `months` months of the series (0 = all).
export function rangeStart(dates, months) {
  if (!dates.length || !months) return dates[0];
  const d = new Date(`${dates[dates.length - 1]}T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - months);
  const cut = d.toISOString().slice(0, 10);
  return dates.find((x) => x >= cut) ?? dates[0];
}

// A real yyyy-mm-dd day with a four-digit year, else null (a year half typed in a date box reads as 0002).
export function day(v) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(v ?? '')) return null;
  const t = Date.parse(`${v}T00:00:00Z`); // NaN for month 13; Feb 30 rolls over to March
  return Number.isFinite(t) && new Date(t).toISOString().slice(0, 10) === v ? v : null;
}

// From and To as the viewer chose them, not trimmed to the data, so the x-axis only moves when they do.
// Not chosen, or no data between them (snapped): the last 12 months up to the latest data point.
export function dateWindow(dates, from, to) {
  const start = rangeStart(dates, 12);
  const last = dates[dates.length - 1];
  let f = from ?? start;
  let t = to ?? last;
  if (f > t) [f, t] = [t, f];
  const snapped = dates.length > 0 && !dates.some((d) => d >= f && d <= t);
  return snapped ? { from: start, to: last, snapped } : { from: f, to: t, snapped };
}

// Date box 'change' handler: empty box = back to the default; a half-typed year waits for the rest.
// settle: makes the dates on screen the viewer's own first (after a snap they differ).
export const onDateBox = (st, key, update, settle) => (e) => {
  const v = day(e.target.value);
  if (!v && e.target.value) return;
  settle();
  st[key] = v;
  update();
};

// x-axis fixed to the window (gaps at either end stay visible).
export const xScale = (from, to) =>
  (from && to ? { scale: { domain: [Date.parse(`${from}T00:00:00Z`), Date.parse(`${to}T00:00:00Z`)] } } : {});

export const dayText = (d) =>
  new Date(`${d}T00:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' });

// Preset buttons: counted back from the latest data point on screen, not from today.
export const presetButtons = () => `
  <div class="viral-presets" role="group" aria-label="Date range up to the latest data point">
    ${PRESETS.map(([t, m]) => `<button type="button" class="viral-preset" data-preset="${t}" aria-pressed="false"
      title="${m ? `The last ${m} months up to the latest data point` : 'Every date with data'}">${t}</button>`).join('')}
  </div>`;

// The chosen dates had no data, so the chart snapped to the latest: say where the data is. dates: sorted.
export function rangeNote(el, win, dates, whose) {
  el.hidden = !win.snapped;
  el.textContent = el.hidden ? '' : `${whose} data from ${dayText(dates[0])} to ${dayText(dates[dates.length - 1])}.`;
}

export function pickOrganism(options, want) {
  if (options.includes(want)) return want;
  return DEFAULT_ORGANISMS.find((o) => options.includes(o)) ?? options[0];
}

// Site menus: name, plus "(historic)" if the site's latest data (index.json "last") is over ACTIVE_DAYS old.
export const siteText = (text, last, now) =>
  text + (last < new Date(now - ACTIVE_DAYS * DAY).toISOString().slice(0, 10) ? HISTORIC_SUFFIX : '');

// Resolve wanted selections against index.json -> valid selections, dropdown options and the file to load.
// "All" is offered only when there is more than one option (as before).
export function resolve(idx, want, now = Date.now()) {
  const provs = idx.p.filter((p) => p.n !== 'Not Applicable'); // not a place: left out of the menu
  const prov = provs.find((p) => p.n === want.province) ?? provs[0];
  const one = (list, v) => (list.length === 1 ? list[0] : list.includes(v) ? v : ALL);

  const cityNames = prov.c.map((c) => c.n);
  const city = one(cityNames, want.city);
  const cityNode = prov.c.find((c) => c.n === city);

  const siteNodes = (cityNode ? [cityNode] : prov.c).flatMap((c) => c.s.map((s) => ({ ...s, city: c.n })));
  const dupe = new Set(siteNodes.map((s) => s.n).filter((n, i, a) => a.indexOf(n) !== i));
  const siteOpts = siteNodes.map((s) => ({
    value: s.id,
    text: siteText(dupe.has(s.n) ? `${label(s.n)} (${label(s.city)})` : label(s.n), s.last, now),
  }));
  const siteNode = siteNodes.length === 1
    ? siteNodes[0]
    : siteNodes.find((s) => s.id === want.site) ?? siteNodes.find((s) => s.n === want.site);

  const node = siteNode ?? cityNode ?? prov;
  const organisms = Object.keys(node.t).sort(byName);
  const organism = pickOrganism(organisms, want.organism);
  const genes = Object.keys(node.t[organism]).sort(byName);
  const gene = one(genes, want.gene);
  const units = [...new Set(gene === ALL ? genes.flatMap((g) => node.t[organism][g]) : node.t[organism][gene])].sort(byName);
  // The unit wanted if this selection has it; else copies/ml for a combined view (City or Site All);
  // else null: update() takes the unit with the most dates once the file is loaded (bestUnit).
  const unit = units.includes(want.unit) ? want.unit : !siteNode && units.includes(VIRAL_UNIT) ? VIRAL_UNIT : null;

  const file = siteNode ? `site/${siteNode.id}` : cityNode ? `city/${cityNode.id}` : `province/${prov.id}`;
  return {
    sel: { province: prov.n, city, site: siteNode ? siteNode.id : ALL, siteName: siteNode?.n ?? null, organism, gene, unit },
    opts: { province: provs.map((p) => p.n), city: cityNames, site: siteOpts, organism: organisms, gene: genes, unit: units },
    file,
    single: !!siteNode,
    place: { province: prov.n, city: siteNode ? siteNode.city : cityNode?.n ?? null, site: siteNode?.n ?? null }, // for portal links
  };
}

// The viewer changed a menu (key) to value. A new organism starts at Gene Target All (gene names belong to one
// organism). A Province, City or Site change sets the LOESS span back to the view's default (span from the URL
// or typed in: gone), and if it lands on a combined view (City or Site All) starts that fresh: City All also
// sets Site All; Gene Target All and unit copies/ml (resolve falls back if they aren't there).
export function choose(idx, st, key, value) {
  st[key] = value;
  if (key === 'city' && value === ALL) st.site = ALL;
  if (key === 'organism') st.gene = ALL;
  if (!['province', 'city', 'site'].includes(key)) return;
  st.span = null;
  if (!resolve(idx, st).single) Object.assign(st, { gene: ALL, unit: VIRAL_UNIT });
}

// Compare sites' usual sites (COMPARE_SITES) as site ids. sites: index.json site nodes ({ id, n }).
export const compareDefaults = (sites) => COMPARE_SITES.map((n) => sites.find((s) => s.n === n)?.id).filter(Boolean);

// "Compare" link: Compare sites with this organism (Gene Target All, its default), the dates if the viewer chose
// them, and, when one site is on screen, that site first and then the usual ones (no site: Compare sites starts
// with its usual ones). sel: resolve().sel. dates: { from, to }, either null.
export function compareHref(idx, sel, dates) {
  const p = new URLSearchParams({ organism: sel.organism });
  if (sel.site !== ALL) {
    const sites = idx.p.filter((x) => x.n !== 'Not Applicable').flatMap((x) => x.c.flatMap((c) => c.s));
    p.set('sites', [...new Set([sel.site, ...compareDefaults(sites)])].slice(0, COMPARE_MAX_SITES).join(','));
  }
  if (dates.from) p.set('from', dates.from);
  if (dates.to) p.set('to', dates.to);
  return `compare.html?${p}`;
}

// ─── Portal links ────────────────────────────────────────────────────────────

const DAY = 86400000;
const PLACE_FIELDS = { province: 'geo_loc_name_state_province_territory', city: 'geo_loc_name_city', site: 'geo_loc_name_site' };
// A record holds up to 3 targets: field prefix + slot number.
const TARGET_FIELDS = { organism: 'target_taxonomic_name_', gene: 'gene_symbol_', unit: 'diagnostic_measurement_unit_' };
const SLOTS = [1, 2, 3];

// Names in the viral files have no [ontology id], but the portal filters on stored values.
// One live query -> { assay: [RT-PCR keys], province|city|site|organism|gene|unit: Map(name -> [stored values]) }.
// Target maps cover all 3 slots. Names are made as the build makes them (blank organism = SARS-CoV-2).
function portalKeys() {
  const targets = Object.entries(TARGET_FIELDS).flatMap(([k, p]) => SLOTS.map((i) => [k, p + i]));
  const fields = ['assay_type', ...Object.values(PLACE_FIELDS), ...targets.map(([, f]) => f)];
  return gql(`{ analysis { aggregations { ${fields.map((f) => `data__${f} { buckets(max: 5000) { key } }`).join(' ')} } } }`)
    .then(({ analysis: { aggregations: a } }) => {
      const out = {
        assay: a.data__assay_type.buckets.map((b) => b.key).filter((k) => trimBrackets(k).toLowerCase() === VIRAL_ASSAY.toLowerCase()),
      };
      const add = (k, f, nameOf) => {
        const m = (out[k] ||= new Map());
        for (const { key } of a[`data__${f}`].buckets) {
          const n = nameOf(key);
          if (!m.get(n)?.includes(key)) m.set(n, [...(m.get(n) || []), key]);
        }
      };
      const province = (key) => (key === '__missing__' ? '' : trimBrackets(key)) || BLANK;
      for (const [k, f] of Object.entries(PLACE_FIELDS)) add(k, f, k === 'province' ? province : blankName);
      for (const [k, f] of targets) add(k, f, k === 'organism' ? viralOrganism : blankName);
      return out;
    });
}

// Filter for one chart date: RT-PCR records at that place, collected that day, with one target slot matching
// the organism, gene (null = all genes) and unit chosen. null if a name isn't in the portal.
export function dateFilter(keys, place, target, date) {
  const parts = [isIn('assay_type', keys.assay)];
  for (const k of ['province', 'city', 'site']) {
    if (!place[k]) continue;
    const v = keys[k].get(place[k]);
    if (!v) return null;
    parts.push(isIn(PLACE_FIELDS[k], v));
  }
  const want = {};
  for (const k of ['organism', 'gene', 'unit']) {
    if (target[k] == null) continue;
    want[k] = keys[k].get(target[k]);
    if (!want[k]) return null;
  }
  const slot = (i) => and(...Object.keys(want).map((k) => isIn(TARGET_FIELDS[k] + i, want[k])));
  const t = Date.parse(`${date}T00:00:00Z`);
  return and(...parts, or(...SLOTS.map(slot)), dateRange(t, t + DAY));
}

// ─── Chart spec ──────────────────────────────────────────────────────────────

// rows: at least one (no rows: the page shows a message instead of a chart).
// height: pixels, or 'container' (the chart element's CSS height, kept on window resize).
export function viralSpec(rows, { unit, yTitle, showLine, log, single, norm, narrow, from, to, height = 560 }) {
  const legendAt = narrow ? 'bottom' : 'right'; // a side legend squeezes the plot on phones
  const minPos = Math.min(...rows.map((r) => r.value).filter((v) => v > 0));
  const scale = log
    ? { type: 'symlog', constant: Number.isFinite(minPos) ? minPos : 1, nice: true }
    : { nice: true, zero: true, domainMin: 0 };
  const x = { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', ...xScale(from, to), axis: { title: 'Date', labelOverlap: true, format: '%b %d, %Y' } };
  const y = (field) => ({ field, type: 'quantitative', scale, axis: { title: yTitle } });
  const num = norm ? '.4~g' : '.4f';
  const tooltip = [
    { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', title: 'Date', format: '%b %d, %Y' },
    { field: 'unit', type: 'nominal', title: 'Measurement unit' },
    ...(single
      ? [
        { field: 'value', type: 'quantitative', title: 'Average', format: num },
        { field: 'valuesList', type: 'nominal', title: 'Datapoints' },
      ]
      : [
        { field: 'value', type: 'quantitative', title: 'Mean', format: num },
        { field: 'n', type: 'quantitative', title: 'n' },
        { field: 'sem', type: 'quantitative', title: 'SEM', format: num },
      ]),
    { field: 'valueSmooth', type: 'quantitative', title: TREND, format: num },
    ...(rows.some((r) => r.link) ? [LINK_LINE] : []),
  ];
  return {
    description: 'Viral load by date: mean with ±SEM error bars and a LOESS trend line',
    width: 'container',
    height,
    autosize: { type: 'fit', contains: 'padding' },
    data: { values: rows.map((r) => ({ ...r, unit })) },
    layer: [
      {
        mark: { type: 'rule', size: 1.5, color: '#a8b3c4', opacity: 0.7 },
        encoding: { x, y: y('errorLow'), y2: { field: 'errorHigh' } },
      },
      {
        mark: showLine
          ? { type: 'line', point: { filled: true, size: 64 }, interpolate: 'linear', strokeWidth: 2 }
          : { type: 'point', size: 64, filled: true },
        encoding: {
          x,
          y: y('value'),
          color: { field: 'unit', type: 'nominal', scale: colorScale([unit]), legend: { title: 'Measurement unit', orient: legendAt } },
        },
      },
      {
        // Monotone curve through the fitted values: smooth, and never overshoots them (so never below 0).
        // Solid: the strokeDash channel ([1, 0] = no gaps) is only there to give the trend a legend entry.
        mark: { type: 'line', interpolate: 'monotone', strokeWidth: 3.125, color: '#878e9b' },
        encoding: {
          x,
          y: y('valueSmooth'),
          strokeDash: { field: 'lineType', type: 'nominal', scale: { domain: [TREND], range: [[1, 0]] }, legend: { title: null, orient: legendAt, symbolStrokeColor: '#878e9b', symbolStrokeWidth: 3 } },
        },
      },
      // Hover: nearest date anywhere in the plot shows a crosshair and the tooltip.
      {
        mark: { type: 'rule', color: '#9ca3af', strokeWidth: 1 },
        params: [{ name: 'hover', select: { type: 'point', encodings: ['x'], nearest: true, on: 'pointerover', clear: 'pointerout' } }],
        encoding: { x, opacity: { condition: { param: 'hover', empty: false, value: 1 }, value: 0 }, tooltip },
      },
    ],
  };
}

// Beta graph (beta.html): viralSpec's chart plus the days too recent to date a peak (shaded), the dashboard's own
// trend to compare with (rows' valueOld, dashed) and a diamond per wave peak (hollow: not sure).
export const OLD_TREND = 'Dashboard trend today';
export function betaSpec(spec, { peaks, recent, old }) {
  const [, , trend] = spec.layer;
  const { x, y } = trend.encoding;
  const hover = spec.layer.pop();
  if (recent) {
    spec.layer.unshift({
      data: { values: [recent] },
      mark: { type: 'rect', color: '#64748b', opacity: 0.1 },
      encoding: { x: { ...x, field: 'from' }, x2: { field: 'to', timeUnit: 'utcyearmonthdate' } },
    });
  }
  if (old) {
    const dash = trend.encoding.strokeDash;
    dash.scale = { domain: [TREND, OLD_TREND], range: [[1, 0], [5, 4]] };
    dash.legend = { ...dash.legend, symbolStrokeWidth: 2 };
    spec.layer.push({
      mark: { type: 'line', interpolate: 'monotone', strokeWidth: 2, color: '#4b5563' },
      encoding: { x, y: { ...y, field: 'valueOld' }, strokeDash: { ...dash, field: 'oldType' } },
    });
    hover.encoding.tooltip.splice(-1, 0, { field: 'valueOld', type: 'quantitative', title: OLD_TREND, format: '.4~g' });
  }
  if (peaks.length) {
    const at = { x, y: { ...y, field: 'height' } };
    spec.layer.push(
      {
        data: { values: peaks },
        mark: { type: 'point', shape: 'diamond', size: 170, filled: true, stroke: '#1f2933', strokeWidth: 2, opacity: 1 },
        encoding: { ...at, fill: { condition: { test: 'datum.sure', value: '#1f2933' }, value: '#ffffff' } },
      },
      {
        data: { values: peaks },
        mark: { type: 'text', dy: -16, fontSize: 12, fontWeight: 600, color: '#1f2933', stroke: '#ffffff', strokeWidth: 3, strokeOpacity: 0.85 },
        encoding: { ...at, text: { field: 'text' } },
      },
      { data: { values: peaks }, mark: { type: 'text', dy: -16, fontSize: 12, fontWeight: 600, color: '#1f2933' }, encoding: { ...at, text: { field: 'text' } } },
    );
  }
  spec.layer.push(hover);
  return spec;
}

// ─── Page ────────────────────────────────────────────────────────────────────

const SELECTS = [
  ['province', 'Province'], ['city', 'City'], ['site', 'Site'],
  ['organism', 'Organism'], ['gene', 'Gene Target'], ['unit', 'Measurement Unit'],
];
const WARNING =
  '<strong>Data Aggregation:</strong> Choosing <strong>All</strong> within any filter combines all data in that category. <br>The plot below <strong> does not </strong> account for potential batch effects arising from differences within the category. <br>We are actively working on normalization methods to address this.';

export function toggle(id, text, checked) {
  return `<label class="viral-show-line-toggle">
    <input type="checkbox" id="${id}" class="viral-toggle-input"${checked ? ' checked' : ''} />
    <span class="viral-toggle-track" aria-hidden="true"></span>
    <span class="viral-toggle-label">${text}</span>
  </label>`;
}
const select = ([key, text]) =>
  `<label class="field-select viral-field-select"><span class="label">${text}</span><select id="viral-${key}"></select></label>`;

// Beta graphs: how much to smooth, in days (both graphs; id prefix viral or compare).
export const windowField = (id) => `<label class="viral-span-field"><span>Smoothing window (days)</span>
  <input type="number" id="${id}-window" class="viral-date-cal-input viral-span-input"
    min="${WAVE_WINDOW_MIN}" max="${WAVE_WINDOW_MAX}" step="7" value="${WAVE_WINDOW}" /></label>`;

const BETA_NOTE = `
  The solid gray line is the trend. Each point on it is worked out from the samples in the <span id="viral-window-shown">${WAVE_WINDOW}</span> days around it, and the closest samples count most. The number of days is the same for every site and virus.<br>
  It is fitted on a log scale, so one very high value can't pull it up. This also makes it run below the average of the points.<br>
  <span id="viral-peak-note"></span>`;
const PEAK_NOTE = `◆ marks the peak of a wave: at least double the level before and after it. ◇ is a less certain peak, which a second method did not find. Peaks are not marked in the first or last ${EDGE_DAYS} days of data (the most recent are shaded) or near gaps in sampling: there is too little data to date them.`;
const NO_PEAK_NOTE = 'Peaks are only marked for a single site. This method has not been tested on several sites combined.';

function markup(beta) {
  return `
  <header class="explore-header">
    <div class="explore-kicker">
      <span class="explore-badge">${beta ? 'Beta' : 'Viral Loads'}</span>
      <h2 class="explore-kicker-text">Trends over time</h2>
    </div>
    <p class="explore-subtitle">See how the portal captures viral load data over time using RT-PCR (reverse transcription polymerase chain reaction) measurements.</p>
    <p class="explore-subtitle">Proof of concept demonstration purposes only. Not for scientific interpretation.</p>
  </header>
  <div class="viral-load-content viral-split">
    <!-- Wide screens: the choices are a column beside the chart (styles.css, .viral-split) -->
    <div class="viral-controls">
      <div class="viral-load-filters">
        <div class="viral-filter-row">${SELECTS.slice(0, 3).map(select).join('')}</div>
        <div class="viral-filter-row">${SELECTS.slice(3).map(select).join('')}</div>
      </div>
      <div class="viral-date-range-wrap" id="viral-date-range">
        <div class="viral-date-calendar-row" role="group" aria-label="Choose dates on the calendar">
          <label class="viral-date-cal-field"><span class="viral-date-cal-label">From</span>
            <input type="date" id="viral-date-from-cal" class="viral-date-cal-input" /></label>
          <label class="viral-date-cal-field"><span class="viral-date-cal-label">To</span>
            <input type="date" id="viral-date-to-cal" class="viral-date-cal-input" /></label>
          ${presetButtons()}
        </div>
        <p class="viral-range-note" id="viral-range-note" role="status" hidden></p>
        <div class="viral-chart-toggles">
          ${toggle('viral-show-line', 'Show line between points', false)}
          ${beta ? toggle('viral-peaks', 'Mark wave peaks', true) + toggle('viral-old', 'Show the dashboard\'s trend too', false)
            : toggle('viral-loess-full-series', 'Full-series LOESS', false)}
          ${toggle('viral-log', 'Log scale', false)}
          ${beta ? windowField('viral') : `<label class="viral-span-field"><span>LOESS span</span>
            <input type="number" id="viral-span" class="viral-date-cal-input viral-span-input"
              min="${LOESS_SPAN_MIN}" max="${LOESS_SPAN_MAX}" step="0.05" value="${LOESS_SPAN}" /></label>`}
        </div>
        <p class="viral-assay-note" id="viral-norm-note" hidden></p>
      </div>
      ${beta ? '' : '<a class="viral-compare-link" id="viral-compare" href="compare.html">Compare multiple sites here →</a>'}
    </div>
    <p class="viral-notice" id="viral-notice" role="status" hidden></p>
    <p id="viral-all-filter-warning" class="viral-all-filter-warning explore-subtitle" hidden aria-live="polite"></p>
    <div class="viral-chart-wrap">
      <div id="viral-load-chart" class="viral-load-chart"></div>
      <p class="explore-subtitle viral-load-smoothing-note" id="viral-smoothing-note">
        ${beta ? BETA_NOTE : `The solid gray trend line is LOESS-smoothed (polynomial degree ${LOESS_DEGREE}, span <span id="viral-span-shown">${LOESS_SPAN}</span>).<br>By default it smooths only across the visible date window. Turn on Full-series LOESS to fit across all data matching your filters.`}
      </p>
    </div>
    <div id="viral-table"></div>
  </div>`;
}

// Note in the empty space under the right-hand legend, as wide as the legend. view null, or it doesn't
// fit above the bottom of the chart: back below the chart. Anchored on the right, so a resize can't move it
// off the legend (the legend keeps its width and stays at the right edge).
function sideNote(note, view) {
  note.classList.remove('viral-side-note');
  note.style.cssText = '';
  const legends = view ? view.scenegraph().root.items[0].items.filter((m) => m.role === 'legend') : [];
  const boxes = legends.flatMap((m) => m.items.map((i) => i.bounds));
  const canvas = view?.container()?.querySelector('canvas, svg');
  if (!boxes.length || !canvas) return;
  const [ox, oy] = view.origin();
  const x1 = Math.min(...boxes.map((b) => b.x1));
  const x2 = Math.max(...boxes.map((b) => b.x2));
  const y2 = Math.max(...boxes.map((b) => b.y2));
  const c = canvas.getBoundingClientRect();
  const w = note.parentElement.getBoundingClientRect();
  note.classList.add('viral-side-note');
  note.style.right = `${w.right - (c.left + ox + x2)}px`;
  note.style.top = `${c.top - w.top + oy + y2 + 16}px`;
  note.style.width = `${x2 - x1}px`;
  if (note.offsetTop + note.offsetHeight > c.bottom - w.top) sideNote(note, null);
}

export function fillSelect(el, options, value, withAll) {
  el.textContent = '';
  const add = (v, t) => {
    const o = document.createElement('option');
    o.value = v;
    o.textContent = t;
    el.append(o);
  };
  if (withAll && options.length !== 1) add(ALL, ALL);
  for (const o of options) (typeof o === 'string' ? add(o, label(o)) : add(o.value, o.text));
  el.value = value;
}

// beta: the version on beta.html, with the trend and wave peaks of waves.js.
export function initViral(rootEl, { beta = false } = {}) {
  rootEl.innerHTML = markup(beta);
  const $ = (id) => rootEl.querySelector(`#${id}`);
  const chartEl = $('viral-load-chart');
  const note = $('viral-smoothing-note');
  const files = new Map(); // path -> Promise<json>
  let idx = null;
  let view = null;
  let seq = 0;
  let shownDates = []; // dates of the series on screen (for the presets)
  let shown = null; // { from, to } on screen: kept when another choice changes. Null after a snap: st still has the chosen dates
  let snapped = null; // { from, to } on screen after a snap
  const linkKeys = portalKeys().catch((err) => { console.error(err); return null; }); // null: chart without links
  // Wanted selections (resolved against the index on every update) and options.
  const st = { province: null, city: null, site: null, organism: null, gene: null, unit: null, from: null, to: null, norm: false, log: false, span: null, window: null };

  const getFile = (p) => {
    if (!files.has(p)) {
      const req = getJSON(`${BASE}${p}.json?v=${encodeURIComponent(idx.generatedAt)}`);
      req.catch(() => files.delete(p));
      files.set(p, req);
    }
    return files.get(p);
  };

  function notice(text) {
    const el = $('viral-notice');
    el.hidden = !text;
    el.textContent = text || '';
  }

  async function update() {
    const token = ++seq;
    const r = resolve(idx, st);
    Object.assign(st, r.sel, { unit: r.sel.unit ?? st.unit }); // unit null: picked below, once the file is in
    for (const [key] of SELECTS) {
      fillSelect($(`viral-${key}`), r.opts[key], r.sel[key], ['city', 'site', 'gene'].includes(key));
    }
    const anyAll = [r.sel.city, r.sel.site, r.sel.gene].includes(ALL);
    const warn = $('viral-all-filter-warning');
    warn.hidden = !anyAll;
    warn.innerHTML = anyAll ? WARNING : '';

    chartEl.classList.add('viral-busy');
    let file;
    let keys;
    try {
      [file, keys] = await Promise.all([getFile(r.file), linkKeys]);
      // Let the browser paint the faded chart before the (blocking) redraw.
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    } catch (err) {
      if (token === seq) {
        failed(chartEl, err, update);
        sideNote(note, null);
      }
      return;
    }
    if (token !== seq) return;

    const { organism, gene } = r.sel;
    const unit = r.sel.unit ?? bestUnit(file, organism, gene) ?? r.opts.unit[0];
    st.unit = unit;
    $('viral-unit').value = unit;
    const ratioOk = organism !== PMMOV && hasRatio(file, organism, gene, unit);
    const norm = st.norm && ratioOk; // PMMoV normalisation: only with ?norm_pmmov=1, no switch on the page (not public yet)
    $('viral-log').checked = st.log;

    const toSeries = r.single ? siteSeries : statSeries;
    const series = toSeries(file, organism, gene, unit, norm);
    const dates = series.map((d) => d.date);
    // PMMoV is often measured for only part of a series: say which part.
    const allDates = norm ? toSeries(file, organism, gene, unit, false).length : dates.length;
    const normNote = $('viral-norm-note');
    normNote.hidden = !st.norm;
    normNote.textContent = !st.norm ? ''
      : !norm ? 'No PMMoV values for this selection: raw values shown.'
      : 'Normalised to PMMoV: each measurement is divided by the Pepper mild mottle virus value in the same unit from the same record, ' +
        'or else from the same site, collection date and collecting organisation.' +
        (dates.length < allDates
          ? ` PMMoV values exist for ${fmt(dates.length)} of ${fmt(allDates)} dates in this selection, from ${dates[0]} to ${dates[dates.length - 1]}.`
          : '');
    $('viral-date-range').classList.toggle('hidden', !dates.length);
    const win = dateWindow(dates, st.from, st.to);
    const { from, to } = win;
    if (dates.length) shown = win.snapped ? null : { from, to };
    snapped = win.snapped ? { from, to } : null;
    syncDates(dates, from, to);
    rangeNote($('viral-range-note'), win, dates, 'This selection has');
    if (!beta) {
      const compare = $('viral-compare');
      compare.href = compareHref(idx, r.sel, st); // st.from, st.to: only dates the viewer chose (other sites' data may go further)
      compare.textContent = r.single ? 'Compare this site with others →' : 'Compare multiple sites here →';
    }

    const visible = series.filter((d) => d.date >= from && d.date <= to);
    const spanDefault = r.single ? LOESS_SPAN : LOESS_SPAN_AREA;
    const span = st.span ?? spanDefault;
    const days = st.window ?? WAVE_WINDOW;
    for (const [id, v] of beta ? [['viral-window', days]] : [['viral-span', span]]) {
      $(id).value = v;
      $(`${id}-shown`).textContent = v;
    }
    const links = new Map(); // date -> portal link
    for (const d of keys ? visible : []) {
      const f = dateFilter(keys, r.place, { organism, gene: gene === ALL ? null : gene, unit }, d.date);
      if (f) links.set(d.date, linkTo(f, "Click to browse this date's samples and see their sources ↗"));
    }
    const old = beta && $('viral-old').checked;
    const oldRows = old ? withTrend(visible, visible, spanDefault) : []; // as the dashboard draws it by default
    const rows = (beta ? windowTrend(visible, series, days) : withTrend(visible, $('viral-loess-full-series').checked ? series : visible, span))
      .map((d, i) => ({ ...d, ...(links.get(d.date) ?? linkTo(null)), ...(old && { valueOld: oldRows[i].valueSmooth, oldType: OLD_TREND }) }));
    const unitLabel = label(unit);
    const narrow = chartEl.clientWidth < 600;
    view?.finalize();
    view = null;
    if (rows.length) {
      const spec = viralSpec(rows, {
        unit: unitLabel,
        yTitle: norm ? `${unitLabel} / PMMoV` : unitLabel,
        showLine: $('viral-show-line').checked,
        log: st.log,
        single: r.single,
        norm,
        narrow,
        from,
        to,
        height: 'container', // styles.css: on wide screens as tall as the choices column
      });
      if (beta) {
        $('viral-peaks').disabled = !r.single;
        $('viral-peak-note').textContent = r.single ? PEAK_NOTE : NO_PEAK_NOTE;
        const last = dates[dates.length - 1];
        const edge = new Date(Date.parse(last) - EDGE_DAYS * DAY).toISOString().slice(0, 10);
        const marks = r.single && $('viral-peaks').checked;
        betaSpec(spec, {
          old,
          peaks: marks ? wavePeaks(series, days).filter((p) => p.date >= from && p.date <= to).map((p) => ({ ...p, text: dayText(p.date) })) : [],
          recent: marks && to > edge ? { from: edge > from ? edge : from, to: last < to ? last : to } : null,
        });
      }
      try {
        const res = await embed(chartEl, spec);
        if (token !== seq) return res.view.finalize(); // a newer update owns the chart
        view = res.view;
      } catch (err) {
        if (token === seq) {
          failed(chartEl, err, update);
          sideNote(note, null);
        }
        return;
      }
      sideNote(note, narrow ? null : view);
    } else {
      const p = document.createElement('p');
      p.className = 'viral-empty';
      p.textContent = 'No data for selected filters';
      chartEl.replaceChildren(p);
      sideNote(note, null);
    }
    chartEl.classList.remove('viral-busy');
    const sig = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(4))) : '');
    dataTable($('viral-table'),
      [{ key: 'date', label: 'Date' }, { key: 'unit', label: norm ? `Unit (/ PMMoV)` : 'Unit' },
        { key: 'mean', label: 'Mean' }, { key: 'n', label: 'n' }, { key: 'sem', label: 'SEM' }, LINK_COL],
      visible.map((d) => ({ date: d.date, unit: unitLabel, mean: sig(d.value), n: d.n, sem: sig(d.sem), link: links.get(d.date)?.link })));

    const custom = st.from || st.to;
    setParams({
      province: r.sel.province,
      city: r.sel.city === ALL ? null : r.sel.city,
      site: r.sel.siteName,
      organism,
      gene: gene === ALL ? null : gene,
      unit,
      from: custom ? from : null,
      to: custom ? to : null,
      norm_pmmov: st.norm ? '1' : null, // kept while browsing selections without PMMoV
      log: st.log ? '1' : null,
      ...(beta ? { window: st.window === WAVE_WINDOW ? null : st.window } : { span: st.span == null || st.span === spanDefault ? null : st.span }),
    });
  }

  function syncDates(dates, from, to) {
    shownDates = dates;
    $('viral-date-from-cal').value = from || '';
    $('viral-date-to-cal').value = to || '';
    const last = dates[dates.length - 1];
    rootEl.querySelectorAll('.viral-preset').forEach((b) => {
      const months = PRESETS.find(([t]) => t === b.dataset.preset)[1];
      b.setAttribute('aria-pressed', String(to === last && from === rangeStart(dates, months)));
    });
  }

  function bind() {
    for (const [key] of SELECTS) {
      $(`viral-${key}`).addEventListener('change', (e) => {
        choose(idx, st, key, e.target.value);
        if (shown) Object.assign(st, shown); // same dates for the new series, so the x-axis stays put
        notice('');
        update();
      });
    }
    const settle = () => { if (snapped) Object.assign(st, snapped); };
    $('viral-date-from-cal').addEventListener('change', onDateBox(st, 'from', update, settle));
    $('viral-date-to-cal').addEventListener('change', onDateBox(st, 'to', update, settle));
    rootEl.querySelectorAll('.viral-preset').forEach((b) => b.addEventListener('click', () => {
      // 12 months is the default (no dates in the URL); other presets become explicit dates.
      const months = PRESETS.find(([t]) => t === b.dataset.preset)[1];
      st.from = months === 12 ? null : rangeStart(shownDates, months);
      st.to = null;
      update();
    }));
    $('viral-show-line').addEventListener('change', update);
    for (const id of beta ? ['viral-peaks', 'viral-old'] : ['viral-loess-full-series']) $(id).addEventListener('change', update);
    $('viral-log').addEventListener('change', (e) => { st.log = e.target.checked; update(); });
    // 'change' fires on Enter or leaving the box, not on every keystroke. Not a number: back to the current span.
    if (beta) $('viral-window').addEventListener('change', (e) => { st.window = parseWindow(e.target.value, WAVE_WINDOW_MIN, WAVE_WINDOW_MAX) ?? st.window; update(); });
    else $('viral-span').addEventListener('change', (e) => { st.span = parseSpan(e.target.value) ?? st.span; update(); });
  }

  function setup(loaded) {
    for (const k of ['province', 'city', 'site', 'organism', 'gene', 'unit']) st[k] = getParam(k);
    st.from = day(getParam('from'));
    st.to = day(getParam('to'));
    st.norm = getParam('norm_pmmov') === '1';
    st.log = getParam('log') === '1';
    st.span = parseSpan(getParam('span'));
    st.window = parseWindow(getParam('window'), WAVE_WINDOW_MIN, WAVE_WINDOW_MAX);
    // Beta starts at one site, where peaks are marked (the dashboard starts at a province).
    if (beta && !st.province && !st.site) st.site = COMPARE_SITES.find((n) => loaded.lookup[n]) ?? null;
    // ?site=<name> alone (links from the map): find its province and city.
    const wantSite = st.site;
    if (wantSite && !st.province && loaded.lookup[wantSite]) [st.province, st.city] = loaded.lookup[wantSite];
    if (wantSite && resolve(loaded, st).sel.siteName !== wantSite) {
      notice(`No RT-PCR viral load data for site "${wantSite}". Showing the default view instead.`);
      Object.assign(st, { province: null, city: null, site: null, organism: null, gene: null, unit: null, from: null, to: null });
    }
    bind();
    idx = loaded;
  }

  // panel() shows loading, and an error + retry if the index cannot be fetched.
  panel(chartEl, async () => {
    if (!idx) setup(await getJSON(`${BASE}index.json`, { cache: 'no-cache' }));
    await update();
  });
}

export async function getJSON(url, init) {
  const res = await fetch(url, init);
  if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
  return res.json();
}
