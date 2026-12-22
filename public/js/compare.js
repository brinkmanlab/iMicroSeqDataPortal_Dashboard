// Compare sites page (compare.html, /compare; linked from the dashboard's viral loads): each site's viral load LOESS trend divided by that site's own peak in the date range, so sites
// with different units, labs and levels share one y axis (% of site peak).
// Data: the scheduled build's site files in data/viral/ (scripts/build-viral-loads.mjs); nothing extra is built.
// Browser globals are only touched inside functions and in the last lines, so the pure helpers import fine in Node.
import {
  PALETTE, COMPARE_LOESS_SPAN, LOESS_SPAN_MIN, LOESS_SPAN_MAX, COMPARE_MAX_SITES, WAVE_WINDOW, WAVE_WINDOW_MIN, WAVE_WINDOW_MAX,
} from './config.js';
import { windowTrend, wavePeaks, parseWindow, EDGE_DAYS } from './waves.js';
import { BLANK } from './rules.js';
import {
  BASE, ALL, PRESETS, toggle, fillSelect, getJSON, siteSeries, bestUnit, withTrend, parseSpan, rangeStart, pickOrganism, label, siteText,
  day, dateWindow, xScale, presetButtons, rangeNote, onDateBox, compareDefaults, windowField,
} from './viral.js';
import { embed, colorScale, panel, failed, dataTable, getParam, setParams } from './charts.js';

const MAX_SITES = COMPARE_MAX_SITES;
// Sites past the palette reuse its colours with dashed lines: each line differs in colour or dash.
export const dashed = (i) => i >= PALETTE.length;
const byName = (a, b) => (a === BLANK) - (b === BLANK) || a.localeCompare(b);
const sig = (v) => (Number.isFinite(v) ? String(Number(v.toPrecision(4))) : '');

// ─── Pure helpers (exported for tests) ───────────────────────────────────────

// index.json -> every site (province "Not Applicable" left out, as on the dashboard) with a unique label:
// its name, plus the city if another site has that name, plus the province if that's still not enough.
// menu: the label as "Add a site" shows it (chart and chips use the plain label).
export function siteList(idx, now = Date.now()) {
  const sites = idx.p.filter((p) => p.n !== 'Not Applicable').flatMap((p) => p.c.flatMap((c) =>
    c.s.map((s) => ({ id: s.id, n: s.n, city: c.n, province: p.n, t: s.t, last: s.last }))));
  const count = (key) => {
    const m = new Map();
    for (const s of sites) m.set(key(s), (m.get(key(s)) || 0) + 1);
    return (s) => m.get(key(s));
  };
  const sameName = count((s) => s.n);
  const sameCity = count((s) => `${s.n}\u0000${s.city}`);
  for (const s of sites) {
    s.label = sameName(s) === 1 ? label(s.n)
      : sameCity(s) === 1 ? `${label(s.n)} (${label(s.city)})`
      : `${label(s.n)} (${label(s.city)}, ${s.province})`;
    s.menu = siteText(s.label, s.last, now);
  }
  return sites;
}

// One site's series (sorted by date) -> its rows from `from` to `to` with the LOESS trend (fitted on the
// whole series, or on the window only when full is false), all multiplied by 100 / the trend's highest value
// in the window, so the trend peaks at 100. raw: not multiplied. LOESS is linear in y, so scaling after the
// fit gives the same curve as scaling the data first.
// trend: another way to fit it, (rows on screen, whole series) -> rows with valueSmooth (beta graph).
// peak is null when the window has no data; rows is empty when the trend is 0 throughout (nothing to scale).
export function scaleToPeak(series, { from, to, span = COMPARE_LOESS_SPAN, full = true, raw = false, trend = null }) {
  const visible = series.filter((d) => d.date >= from && d.date <= to);
  if (!visible.length) return { peak: null, rows: [] };
  const fitted = trend ? trend(visible, series) : withTrend(visible, full ? series : visible, span);
  const peak = Math.max(...fitted.map((d) => d.valueSmooth));
  const k = raw ? 1 : peak > 0 ? 100 / peak : 0;
  if (!k) return { peak, rows: [] };
  return {
    peak,
    rows: fitted.map((d) => ({
      date: d.date, mean: d.value, n: d.n, trendRaw: d.valueSmooth, value: d.value * k, trend: d.valueSmooth * k,
    })),
  };
}

// rows: { site, unit, date, mean, n, trendRaw, value, trend }. sites: labels in the order chosen (keeps colours).
// Click a legend entry to highlight that site; hover shows the nearest point of any line.
// height: pixels, or 'container' (the chart element's CSS height, kept on window resize).
export function compareSpec(rows, { sites, yTitle, log, points, raw, narrow, from, to, empty = 'No data for selected filters', height = 520 }) {
  if (!rows.length) {
    return {
      description: 'Viral load trends by site',
      data: { values: [{}] },
      mark: { type: 'text', align: 'center', fontSize: 14 },
      encoding: { text: { value: empty } },
    };
  }
  const minPos = Math.min(...rows.map((r) => r.trend).filter((v) => v > 0));
  const scale = log
    ? { type: 'symlog', constant: Number.isFinite(minPos) ? minPos : 1, nice: true }
    : { nice: true, zero: true, domainMin: 0 };
  const x = { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', ...xScale(from, to), axis: { title: 'Date', labelOverlap: true, format: '%b %d, %Y' } };
  const y = (field) => ({ field, type: 'quantitative', scale, axis: { title: yTitle } });
  // Same legend on colour and dash, so Vega-Lite draws one legend with a line sample per site.
  const legend = {
    title: 'Site (click to highlight)', orient: narrow ? 'bottom' : 'right', labelLimit: 240, columns: narrow ? 1 : undefined,
    symbolType: 'stroke', symbolStrokeWidth: 2.5, symbolSize: 300,
  };
  const color = { field: 'site', type: 'nominal', scale: colorScale(sites), legend };
  const dash = { field: 'site', type: 'nominal', scale: { domain: sites, range: sites.map((_, i) => (dashed(i) ? [6, 4] : [1, 0])) }, legend };
  const picked = (on, off) => ({ condition: { param: 'pick', value: on }, value: off });
  const tooltip = [
    { field: 'site', type: 'nominal', title: 'Site' },
    { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', title: 'Date', format: '%b %d, %Y' },
    ...(raw ? [] : [{ field: 'trend', type: 'quantitative', title: 'Trend (% of site peak)', format: '.1f' }]),
    { field: 'trendRaw', type: 'quantitative', title: 'Trend', format: '.4~g' },
    { field: 'mean', type: 'quantitative', title: 'Mean', format: '.4~g' },
    { field: 'n', type: 'quantitative', title: 'n' },
    { field: 'unit', type: 'nominal', title: 'Measurement unit' },
  ];
  return {
    description: raw ? 'Viral load trends by site' : 'Viral load trends by site, each as a percentage of its own peak',
    width: 'container',
    height,
    autosize: { type: 'fit', contains: 'padding' },
    data: { values: rows },
    layer: [
      ...(points ? [{ mark: { type: 'point', filled: true, size: 36 }, encoding: { x, y: y('value'), color, opacity: picked(0.45, 0.06) } }] : []),
      {
        // Monotone curve through the fitted values, as on the dashboard: smooth, never overshoots them.
        mark: { type: 'line', interpolate: 'monotone', strokeWidth: 2.5 },
        params: [{ name: 'pick', select: { type: 'point', fields: ['site'] }, bind: 'legend' }],
        encoding: { x, y: y('trend'), color, strokeDash: dash, opacity: picked(1, 0.12) },
      },
      {
        mark: { type: 'point', filled: true, size: 80 },
        params: [{ name: 'hover', select: { type: 'point', nearest: true, on: 'pointerover', clear: 'pointerout' } }],
        encoding: { x, y: y('trend'), color, opacity: { condition: { param: 'hover', empty: false, value: 1 }, value: 0 }, tooltip },
      },
    ],
  };
}

// Beta graph: a diamond per wave peak, in its site's colour (hollow: not sure). peaks: { site, date, value, sure }.
export function addPeaks(spec, peaks) {
  if (!peaks.length || !spec.layer) return spec;
  const line = spec.layer.find((l) => l.mark.type === 'line').encoding;
  const { domain, range } = line.color.scale;
  const layer = {
    data: { values: peaks.map((p) => ({ ...p, fill: p.sure ? range[domain.indexOf(p.site)] : '#ffffff' })) },
    mark: { type: 'point', shape: 'diamond', size: 130, strokeWidth: 2 },
    encoding: {
      x: line.x,
      y: { ...line.y, field: 'value' },
      stroke: line.color,
      fill: { field: 'fill', type: 'nominal', scale: null },
      opacity: line.opacity,
    },
  };
  spec.layer.splice(-1, 0, layer); // under the hover layer
  return spec;
}

// ─── Page ────────────────────────────────────────────────────────────────────

const select = (id, text) =>
  `<label class="field-select viral-field-select"><span class="label">${text}</span><select id="${id}"></select></label>`;

const BETA_NOTE = `
  Each line is one site's trend, divided by that site's highest trend value between From and To, so 100% is each site's own peak.
  Lines compare timing and shape, not size: 100% at one site can be less virus than 20% at another.<br>
  Each point on a line is worked out from the samples in the <span id="compare-window-shown">${WAVE_WINDOW}</span> days around it, and the closest samples count most. The number of days is the same for every site, so differences in how often sites are sampled matter less.<br>
  ◆ marks the peak of a wave: at least double the level before and after it. ◇ is a less certain peak, which a second method did not find. Peaks are not marked in the first or last ${EDGE_DAYS} days of a site's data or near gaps in sampling: there is too little data to date them.<br>
  Scaling removes the measurement unit (each site uses its unit with the most dates), but not differences in lab methods, gene targets or sampling between sites.
  Log scale shows fold change. Click a site in the legend to highlight it.`;

function markup(beta) {
  return `
  <header class="explore-header">
    <div class="explore-kicker">
      <span class="explore-badge">Beta</span>
      <h2 class="explore-kicker-text">Compare sites</h2>
    </div>
    <p class="explore-subtitle">Viral load trends (RT-PCR) at up to ${MAX_SITES} sites on one chart, each shown as a percentage of its own peak.</p>
    <p class="explore-subtitle">Proof of concept demonstration purposes only. Not for scientific interpretation.</p>
  </header>
  <div class="viral-load-content viral-split compare-split">
    <!-- Wide screens: the choices are a column beside the chart (styles.css, .viral-split) -->
    <div class="viral-controls">
      <div class="viral-load-filters">
        <div class="viral-filter-row">
          ${select('compare-organism', 'Organism')}${select('compare-gene', 'Gene Target')}${select('compare-add', 'Add a site')}
        </div>
      </div>
      <div class="viral-date-range-wrap" id="compare-date-range">
        <div class="viral-date-calendar-row" role="group" aria-label="Choose dates on the calendar">
          <label class="viral-date-cal-field"><span class="viral-date-cal-label">From</span>
            <input type="date" id="compare-from" class="viral-date-cal-input" /></label>
          <label class="viral-date-cal-field"><span class="viral-date-cal-label">To</span>
            <input type="date" id="compare-to" class="viral-date-cal-input" /></label>
          ${presetButtons()}
        </div>
        <p class="viral-range-note" id="compare-range-note" role="status" hidden></p>
        <div class="viral-chart-toggles">
          ${toggle('compare-scale', '% of each site\'s peak', true)}
          ${toggle('compare-points', 'Show data points', false)}
          ${beta ? toggle('compare-peaks', 'Mark wave peaks', true) + toggle('compare-old', 'Switch to the current Compare trend', false)
            : toggle('compare-full', 'Full-series LOESS', true)}
          ${toggle('compare-log', 'Log scale', false)}
          ${beta ? windowField('compare') : `<label class="viral-span-field"><span>LOESS span</span>
            <input type="number" id="compare-span" class="viral-date-cal-input viral-span-input"
              min="${LOESS_SPAN_MIN}" max="${LOESS_SPAN_MAX}" step="0.05" value="${COMPARE_LOESS_SPAN}" /></label>`}
        </div>
      </div>
    </div>
    <div class="viral-chart-wrap">
      <!-- Sites on top of the chart: they wrap, and scroll past three rows on wide screens (styles.css) -->
      <div class="beta-chips compare-chips" id="compare-chips" role="list" aria-label="Sites compared"></div>
      <p class="viral-notice" id="compare-notice" role="status" hidden></p>
      <div id="compare-chart" class="viral-load-chart"></div>
    </div>
    <p class="explore-subtitle viral-load-smoothing-note">${beta ? BETA_NOTE : `
      Each line is one site's LOESS trend (polynomial degree 2, span <span id="compare-span-shown">${COMPARE_LOESS_SPAN}</span>), divided by that site's highest trend value between From and To, so 100% is each site's own peak.
      Lines compare timing and shape, not size: 100% at one site can be less virus than 20% at another.<br>
      Scaling removes the measurement unit (each site uses its unit with the most dates), but not differences in lab methods, gene targets or sampling between sites.
      Log scale shows fold change. Click a site in the legend to highlight it.`}
    </p>
    <div id="compare-table"></div>
  </div>`;
}

// "Add a site" menu: sites with data for the organism and not yet chosen, grouped by province.
function fillAdd(el, sites, chosen, organism) {
  const full = chosen.length >= MAX_SITES;
  el.replaceChildren(new Option(full ? 'Max number of sites reached' : 'Choose…', ''));
  el.disabled = full;
  const groups = new Map();
  for (const s of sites) {
    if (!s.t[organism] || chosen.includes(s.id)) continue;
    if (!groups.has(s.province)) {
      const g = document.createElement('optgroup');
      g.label = s.province;
      groups.set(s.province, g);
      el.append(g);
    }
    groups.get(s.province).append(new Option(s.menu, s.id));
  }
  el.value = '';
}

// beta: the version on beta.html, with the trend and wave peaks of waves.js. prefix: put before its keys in the
// address, so it can share a page with the viral loads graph.
export function compareSites(rootEl, { beta = false, prefix = '' } = {}) {
  rootEl.innerHTML = markup(beta);
  const param = (k) => getParam(prefix + k);
  const $ = (id) => rootEl.querySelector(`#${id}`);
  const chartEl = $('compare-chart');
  const files = new Map(); // site id -> Promise<json>
  let idx = null;
  let sites = []; // siteList(idx), by province then label
  let byId = new Map();
  let lost = 0; // sites in the address that aren't in the data (said once)
  let seq = 0;
  let shownDates = [];
  let shown = null; // { from, to } on screen: kept when the sites or other choices change. Null after a snap: st still has the chosen dates
  let snapped = null; // { from, to } on screen after a snap
  // Another choice: same dates as now, so the x-axis stays put.
  const keep = () => { if (shown) Object.assign(st, shown); };
  // Viewer's choices; null = default. Resolved against the data on every update.
  const st = { organism: null, gene: null, ids: [], from: null, to: null, span: null, window: null, log: false, raw: false };

  const getFile = (id) => {
    if (!files.has(id)) {
      const req = getJSON(`${BASE}site/${id}.json?v=${encodeURIComponent(idx.generatedAt)}`);
      req.catch(() => files.delete(id));
      files.set(id, req);
    }
    return files.get(id);
  };
  const fail = (err) => {
    chartEl.classList.remove('viral-busy');
    failed(chartEl, err, update);
  };

  function notice(text) {
    const el = $('compare-notice');
    el.hidden = !text;
    el.textContent = text || '';
  }

  function chips(chosen, colors) {
    $('compare-chips').replaceChildren(...chosen.map((s, i) => {
      const chip = document.createElement('span');
      chip.className = 'beta-chip';
      chip.setAttribute('role', 'listitem');
      const dot = document.createElement('span');
      dot.className = 'beta-chip-dot';
      dot.style.borderTop = `3px ${dashed(i) ? 'dashed' : 'solid'} ${colors[i]}`;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'beta-chip-remove';
      btn.textContent = '×';
      btn.title = 'Remove';
      btn.setAttribute('aria-label', `Remove ${s.label}`);
      btn.onclick = () => {
        st.ids = st.ids.filter((id) => id !== s.id);
        keep();
        update();
      };
      chip.append(dot, s.label, btn);
      return chip;
    }));
  }

  async function update() {
    const token = ++seq;
    const organisms = [...new Set(sites.flatMap((s) => Object.keys(s.t)))].sort(byName);
    const organism = pickOrganism(organisms, st.organism);
    fillSelect($('compare-organism'), organisms, organism, false);
    const chosen = st.ids.map((id) => byId.get(id));
    const genes = [...new Set(chosen.flatMap((s) => Object.keys(s.t[organism] || {})))].sort(byName);
    const gene = genes.length === 1 ? genes[0] : genes.includes(st.gene) ? st.gene : ALL;
    fillSelect($('compare-gene'), genes, gene, true);
    fillAdd($('compare-add'), sites, st.ids, organism);
    const labels = chosen.map((s) => s.label);
    chips(chosen, colorScale(labels).range);
    $('compare-scale').checked = !st.raw;
    $('compare-log').checked = st.log;

    chartEl.classList.add('viral-busy');
    let loaded;
    try {
      loaded = await Promise.all(chosen.map((s) => (s.t[organism] ? getFile(s.id) : null)));
      // Let the browser paint the faded chart before the (blocking) redraw.
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
    } catch (err) {
      if (token === seq) fail(err);
      return;
    }
    if (token !== seq) return;

    // Each site in its unit with the most dates: sites report in different units, and scaling each to its own peak
    // is what makes them comparable.
    const per = chosen.map((s, i) => {
      const unit = loaded[i] && bestUnit(loaded[i], organism, gene);
      return { s, unit, series: unit ? siteSeries(loaded[i], organism, gene, unit, false) : [] };
    });
    const dates = [...new Set(per.flatMap((p) => p.series.map((d) => d.date)))].sort();
    $('compare-date-range').classList.toggle('hidden', !dates.length);
    const win = dateWindow(dates, st.from, st.to);
    const { from, to } = win;
    if (dates.length) shown = win.snapped ? null : { from, to };
    snapped = win.snapped ? { from, to } : null;
    syncDates(dates, from, to);
    const withData = per.filter((p) => p.series.length).length;
    rangeNote($('compare-range-note'), win, dates, withData === 1 ? 'This site has' : 'These sites have');

    const span = st.span ?? COMPARE_LOESS_SPAN;
    const days = st.window ?? WAVE_WINDOW;
    for (const [id, v] of beta ? [['compare-window', days]] : [['compare-span', span]]) {
      $(id).value = v;
      $(`${id}-shown`).textContent = v;
    }
    const old = beta && $('compare-old').checked; // the live page's trend instead (its default span, full series)
    const fit = beta && !old ? { trend: (visible, series) => windowTrend(visible, series, days) } : { full: beta || $('compare-full').checked };
    const peaks = [];
    const rows = [];
    const missing = [];
    const outside = [];
    const flat = [];
    for (const p of per) {
      if (!p.series.length) {
        missing.push(p.s.label);
        continue;
      }
      const { peak, rows: r } = scaleToPeak(p.series, { from, to, span, ...fit, raw: st.raw });
      if (peak == null) outside.push(p.s.label);
      else if (!r.length) flat.push(p.s.label);
      for (const d of r) rows.push({ ...d, site: p.s.label, unit: label(p.unit) });
      if (beta && !old && r.length && $('compare-peaks').checked) {
        for (const w of wavePeaks(p.series, days)) {
          // A peak between two samples can be a hair above the highest trend value at a sample: keep it at 100%.
          if (w.date >= from && w.date <= to) peaks.push({ ...w, site: p.s.label, value: Math.min(w.height, peak) * (st.raw ? 1 : 100 / peak) });
        }
      }
    }
    const units = [...new Set(per.filter((p) => p.series.length).map((p) => label(p.unit)))];
    const what = gene === ALL ? organism : `${organism} (${label(gene)})`;
    notice([
      lost ? `${lost} site${lost > 1 ? 's' : ''} in the address ${lost > 1 ? 'are' : 'is'} not in the viral load data and left out.` : '',
      missing.length ? `No ${what} data: ${missing.join(', ')}.` : '',
      outside.length ? `No data in this date range: ${outside.join(', ')}.` : '',
      flat.length ? `Trend is 0 throughout this date range, so it can't be scaled: ${flat.join(', ')}.` : '',
      st.raw && units.length > 1 ? `These sites use different units (${units.join('; ')}), so raw values can't be compared. Turn % of each site's peak back on.` : '',
    ].filter(Boolean).join(' '));
    lost = 0;

    const spec = compareSpec(rows, {
      sites: labels,
      yTitle: !st.raw ? "% of site's peak" : units.length === 1 ? units[0] : 'Value (units differ)',
      log: st.log,
      points: $('compare-points').checked,
      raw: st.raw,
      narrow: chartEl.clientWidth < 600,
      from,
      to,
      empty: chosen.length ? 'No data for selected filters' : 'Add a site to compare',
      height: 'container', // styles.css: on wide screens the space under the sites, beside the choices
    });
    addPeaks(spec, peaks);
    try {
      const res = await embed(chartEl, spec);
      if (token !== seq) return res.view.finalize(); // a newer update owns the chart
    } catch (err) {
      if (token === seq) fail(err);
      return;
    }
    chartEl.classList.remove('viral-busy');
    dataTable($('compare-table'),
      [{ key: 'site', label: 'Site' }, { key: 'unit', label: 'Unit' }, { key: 'date', label: 'Date' },
        { key: 'mean', label: 'Mean' }, { key: 'n', label: 'n' }, { key: 'trendRaw', label: 'Trend' },
        ...(st.raw ? [] : [{ key: 'trend', label: 'Trend (% of site peak)' }])],
      rows.map((d) => ({ ...d, mean: sig(d.mean), trendRaw: sig(d.trendRaw), trend: d.trend.toFixed(1) })),
      { file: 'compare-sites' });

    const custom = st.from || st.to;
    const state = {
      organism,
      gene: gene === ALL || genes.length === 1 ? null : gene,
      sites: st.ids.join(',') || null,
      from: custom ? from : null,
      to: custom ? to : null,
      ...(beta ? { window: st.window === WAVE_WINDOW ? null : st.window } : { span: st.span == null || st.span === COMPARE_LOESS_SPAN ? null : st.span }),
      log: st.log ? '1' : null,
      raw: st.raw ? '1' : null,
    };
    setParams(Object.fromEntries(Object.entries(state).map(([k, v]) => [prefix + k, v])));
  }

  function syncDates(dates, from, to) {
    shownDates = dates;
    $('compare-from').value = from || '';
    $('compare-to').value = to || '';
    const last = dates[dates.length - 1];
    rootEl.querySelectorAll('.viral-preset').forEach((b) => {
      const months = PRESETS.find(([t]) => t === b.dataset.preset)[1];
      b.setAttribute('aria-pressed', String(to === last && from === rangeStart(dates, months)));
    });
  }

  function bind() {
    // A new organism starts at Gene Target All (gene names belong to one organism).
    $('compare-organism').onchange = (e) => { Object.assign(st, { organism: e.target.value, gene: null }); keep(); update(); };
    $('compare-gene').onchange = (e) => { st.gene = e.target.value; keep(); update(); };
    $('compare-add').onchange = (e) => {
      if (e.target.value && st.ids.length < MAX_SITES) st.ids.push(e.target.value);
      keep();
      update();
    };
    const settle = () => { if (snapped) Object.assign(st, snapped); };
    $('compare-from').onchange = onDateBox(st, 'from', update, settle);
    $('compare-to').onchange = onDateBox(st, 'to', update, settle);
    rootEl.querySelectorAll('.viral-preset').forEach((b) => b.addEventListener('click', () => {
      // 12 months is the default (no dates in the URL); other presets become explicit dates.
      const months = PRESETS.find(([t]) => t === b.dataset.preset)[1];
      st.from = months === 12 ? null : rangeStart(shownDates, months);
      st.to = null;
      update();
    }));
    $('compare-scale').onchange = (e) => { st.raw = !e.target.checked; update(); };
    $('compare-points').onchange = update;
    for (const id of beta ? ['compare-peaks', 'compare-old'] : ['compare-full']) $(id).onchange = update;
    $('compare-log').onchange = (e) => { st.log = e.target.checked; update(); };
    // 'change' fires on Enter or leaving the box. Not a number: back to the current span.
    if (beta) $('compare-window').onchange = (e) => { st.window = parseWindow(e.target.value, WAVE_WINDOW_MIN, WAVE_WINDOW_MAX) ?? st.window; update(); };
    else $('compare-span').onchange = (e) => { st.span = parseSpan(e.target.value) ?? st.span; update(); };
  }

  function setup(loaded) {
    idx = loaded;
    sites = siteList(idx).sort((a, b) => a.province.localeCompare(b.province) || a.label.localeCompare(b.label));
    byId = new Map(sites.map((s) => [s.id, s]));
    const want = param('sites');
    const ids = want != null
      ? want.split(',').filter(Boolean)
      : compareDefaults(sites);
    st.ids = [...new Set(ids.filter((id) => byId.has(id)))].slice(0, MAX_SITES);
    lost = new Set(ids.filter((id) => !byId.has(id))).size;
    for (const k of ['organism', 'gene']) st[k] = param(k);
    st.from = day(param('from'));
    st.to = day(param('to'));
    st.span = beta ? null : parseSpan(param('span'));
    st.window = parseWindow(param('window'), WAVE_WINDOW_MIN, WAVE_WINDOW_MAX);
    st.log = param('log') === '1';
    st.raw = param('raw') === '1';
    bind();
  }

  // panel() shows loading, and an error + retry if the index cannot be fetched.
  panel(chartEl, async () => {
    if (!idx) setup(await getJSON(`${BASE}index.json`, { cache: 'no-cache' }));
    await update();
  });
}

// compare.html only: beta.js imports this file too and starts its own.
if (globalThis.document?.getElementById('compare-root')) compareSites(document.getElementById('compare-root'));
