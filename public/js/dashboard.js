// Interactive Dashboard page: sample explorer (live) and viral loads (files from the scheduled build, js/viral.js).
// Data quality checks are their own page (qa.html, js/qa.js), linked from the footer.
import { gql, aliasedMany, and, isIn, periodRange } from './api.js';
import { trimBrackets, monthKey } from './rules.js';
import { EXPLORER_FIELDS, EXPLORER_DEFAULT_X, EXPLORER_DEFAULT_SEGMENT, EXPLORER_TOP_N, PALETTE } from './config.js';
import {
  embed, panel, whenVisible, dataTable, colorScale, getParam, setParams, setFooter, linkTo, LINK_TIP, LINK_COL,
} from './charts.js';
import { DIMS_QUERY, readDims, countsOf, splitBy, isTime, orBackup } from './backup.js';
import { initViral } from './viral.js';

const label = (f) => EXPLORER_FIELDS[f] || f;

// ─── Explorer ────────────────────────────────────────────────────────────────

const periodDate = (f, key) => (f === 'Year' ? `${key}-01-01` : `${key}-01`);

// Counts for any field pair: { dim, rows: [{ x, seg, n }] }, live or from the backup.
const loadCounts = (x, seg) => orBackup(
  async () => {
    const dim = readDims((await gql(DIMS_QUERY)).analysis.aggregations);
    return { dim, rows: await crossTab(x, seg, dim, (by, other) => aliasedMany(splitBy(by, dim), countsOf([other]))) };
  },
  async (backup) => {
    const dim = readDims(backup.dims);
    return { dim, rows: await crossTab(x, seg, dim, (by) => backup.by[by]) };
  },
);

// getCounts(by, other): counts of the other field per splitBy(by) block, by alias.
async function crossTab(x, seg, dim, getCounts) {
  // One field only: counts straight from the dimensions request.
  if (x === seg || (isTime(x) && isTime(seg))) {
    if (isTime(x)) {
      const keyOf = x === 'Year' ? (t) => new Date(t).getUTCFullYear().toString() : monthKey;
      const by = new Map();
      for (const [t, n] of dim.daily) by.set(keyOf(t), (by.get(keyOf(t)) || 0) + n);
      return [...by].filter(([, n]) => n).map(([k, n]) => ({ x: periodDate(x, k), seg: label(x), n }));
    }
    return dim.dims[x].map((v) => ({ x: v.label, seg: label(x), n: v.n }));
  }

  // Split by the time field if there is one, else by the segment field; count the other field in each block.
  const by = isTime(x) ? x : seg;
  const other = by === x ? seg : x;
  const res = await getCounts(by, other);
  const rows = [];
  for (const b of splitBy(by, dim)) {
    for (const { key, doc_count: n } of res[b.alias][`data__${other}`].buckets) {
      if (key === '__missing__') continue;
      const v = trimBrackets(key) || key;
      rows.push(by === x ? { x: periodDate(x, b.key), seg: v, n } : { x: v, seg: b.key, n });
    }
  }
  return rows;
}

// Merge duplicate (x, seg) rows; fold segments past the top N into "Other".
function shape(rows, x, seg) {
  const totals = new Map();
  for (const r of rows) totals.set(r.seg, (totals.get(r.seg) || 0) + r.n);
  const ranked = [...totals.keys()].filter((s) => s !== 'Other').sort((a, b) => totals.get(b) - totals.get(a));
  const keep = new Set(ranked.slice(0, EXPLORER_TOP_N));
  const order = ranked.filter((s) => keep.has(s));
  if (isTime(seg)) order.sort(); // periods read best in time order
  const merged = new Map();
  for (const r of rows) {
    const s = keep.has(r.seg) ? r.seg : 'Other';
    const k = `${r.x}␞${s}`;
    const e = merged.get(k) || { x: r.x, seg: s, n: 0 };
    e.n += r.n;
    merged.set(k, e);
  }
  const out = [...merged.values()];
  if (out.some((r) => r.seg === 'Other')) order.push('Other');
  const xTotals = new Map();
  for (const r of out) xTotals.set(r.x, (xTotals.get(r.x) || 0) + r.n);
  const xOrder = [...xTotals.keys()].sort(isTime(x) ? undefined : (a, b) => xTotals.get(b) - xTotals.get(a));
  out.forEach((r) => { r.rank = order.indexOf(r.seg); });
  return { rows: out, order, xOrder };
}

// Portal link per bar segment: the x value and the segment value (a period, every stored spelling
// of a value, or "Other": the values not shown on their own). Time "Other" (scattered periods) gets none.
function addLinks({ rows, order, xOrder }, x, seg, dim) {
  const one = x === seg || (isTime(x) && isTime(seg));
  const filter = (f, v, shown) => {
    if (isTime(f)) return v === 'Other' ? undefined : periodRange(v.slice(0, f === 'Year' ? 4 : 7));
    const vals = dim.dims[f];
    if (v === 'Other') return isIn(f, vals.filter((d) => !shown.includes(d.label)).flatMap((d) => d.raw));
    const hit = vals.find((d) => d.label === v);
    return hit ? isIn(f, hit.raw) : undefined;
  };
  for (const r of rows) {
    const fx = filter(x, r.x, xOrder);
    const fs = one ? null : filter(seg, r.seg, order);
    Object.assign(r, linkTo(fx !== undefined && fs !== undefined ? and(fx, fs) : null));
  }
}

// Tiny segments (e.g. 50 samples next to 200k) would be thinner than the white gap between
// segments and show no colour. Draw each at least this share of the tallest bar (or of its own
// bar in Percent): ~3 px. Tooltips and the data table keep the true counts.
const MIN_SHARE = 0.006;

function explorerSpec({ rows, order, xOrder }, x, seg, pct, narrow) {
  const time = isTime(x);
  const xTotals = new Map();
  for (const r of rows) xTotals.set(r.x, (xTotals.get(r.x) || 0) + r.n);
  const tallest = Math.max(...xTotals.values());
  const values = rows.map((r) => ({
    ...r,
    shown: Math.max(r.n, MIN_SHARE * (pct ? xTotals.get(r.x) : tallest)),
    desc: `${r.x}, ${r.seg}: ${r.n.toLocaleString('en-CA')} samples`, // screen readers: true count
  }));
  const unit = x === 'Year' ? 'utcyear' : 'utcyearmonth';
  const xEnc = time
    ? { field: 'x', type: 'temporal', timeUnit: unit, title: null, axis: { format: x === 'Year' ? '%Y' : '%b %Y', labelOverlap: true, grid: false } }
    : { field: 'x', type: 'nominal', sort: xOrder, title: label(x), axis: { labelAngle: xOrder.length > 6 ? -35 : 0, labelLimit: 180 } };
  const single = order.length === 1;
  return {
    width: 'container',
    height: 480,
    data: { values },
    mark: { type: 'bar', ...(time && x !== 'Year' ? { strokeWidth: 0 } : {}) }, // monthly bars too thin for a gap
    encoding: {
      x: xEnc,
      y: {
        aggregate: 'sum', field: 'shown', type: 'quantitative', stack: pct ? 'normalize' : 'zero',
        title: pct ? 'Share of samples' : 'Samples', axis: { format: pct ? '.0%' : '~s' },
      },
      color: single
        ? { value: PALETTE[0] }
        : { field: 'seg', type: 'nominal', sort: order, scale: colorScale(order), legend: { title: label(seg), orient: narrow ? 'bottom' : 'right', columns: narrow ? 1 : undefined, labelLimit: 360 } },
      order: { field: 'rank', type: 'quantitative' },
      description: { field: 'desc' },
      detail: { field: 'link' }, // keeps the link through the sum
      tooltip: [
        time ? { field: 'x', type: 'temporal', timeUnit: unit, title: label(x), format: x === 'Year' ? '%Y' : '%B %Y' } : { field: 'x', title: label(x) },
        ...(single ? [] : [{ field: 'seg', title: label(seg) }]),
        { aggregate: 'sum', field: 'n', type: 'quantitative', title: 'Samples', format: ',' },
        LINK_TIP,
      ],
    },
  };
}

function explorer() {
  const xSel = document.getElementById('explorer-x');
  const segSel = document.getElementById('explorer-seg');
  const chart = document.getElementById('explorer-chart');
  const table = document.getElementById('explorer-table');
  const btnCount = document.getElementById('explorer-count');
  const btnPct = document.getElementById('explorer-pct');

  for (const [f, l] of Object.entries(EXPLORER_FIELDS)) {
    xSel.add(new Option(l, f));
    segSel.add(new Option(l, f));
  }
  const pick = (k, dflt) => (EXPLORER_FIELDS[getParam(k)] ? getParam(k) : dflt);
  xSel.value = pick('x', EXPLORER_DEFAULT_X);
  segSel.value = pick('seg', EXPLORER_DEFAULT_SEGMENT);
  let pct = getParam('pct') === '1';

  const draw = () => {
    const x = xSel.value;
    const seg = segSel.value;
    btnCount.setAttribute('aria-pressed', String(!pct));
    btnPct.setAttribute('aria-pressed', String(pct));
    setParams({ x: x === EXPLORER_DEFAULT_X ? null : x, seg: seg === EXPLORER_DEFAULT_SEGMENT ? null : seg, pct: pct ? '1' : null });
    return panel(chart, async (el, stale) => {
      const { dim, rows } = await loadCounts(x, seg);
      const shaped = shape(rows, x, seg);
      if (stale()) return; // a newer choice is loading
      addLinks(shaped, x, seg, dim);
      await embed(chart, explorerSpec(shaped, x, seg, pct, chart.clientWidth < 700));
      dataTable(table, [{ key: 'x', label: label(x) }, { key: 'seg', label: label(seg) }, { key: 'n', label: 'Samples' }, LINK_COL],
        shaped.rows.map((r) => ({ ...r, x: isTime(x) ? r.x.slice(0, x === 'Year' ? 4 : 7) : r.x })));
    });
  };

  xSel.onchange = draw;
  segSel.onchange = draw;
  document.getElementById('explorer-swap').onclick = () => {
    [xSel.value, segSel.value] = [segSel.value, xSel.value];
    draw();
  };
  btnCount.onclick = () => { pct = false; draw(); };
  btnPct.onclick = () => { pct = true; draw(); };
  draw();
}

// ─── Start ───────────────────────────────────────────────────────────────────

if (getParam('qa') === '1') location.replace('qa.html'); // old links: checks used to live on this page
explorer();
const viral = document.getElementById('viral');
const startViral = () => initViral(document.getElementById('viral-root'));
// Deep link from the map (?site=…#viral): load straight away instead of waiting for scroll.
if (getParam('site') || location.hash === '#viral') startViral();
else whenVisible(viral, startViral);
setFooter();
