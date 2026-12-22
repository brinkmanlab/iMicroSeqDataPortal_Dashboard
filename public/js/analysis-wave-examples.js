// Worked examples in the wave characteristics write-up (analysis-wave-characteristics.js): real series, drawn with the beta
// graphs' own code (viral.js, compare.js and waves.js, as on beta.html). Data and waves:
// public/analysis/wave-characteristics/examples.json, written by analysis/wave-characteristics/examples.mjs.
// Browser globals are only touched inside functions, so the pure helpers import fine in Node.
import { PALETTE, SARS2 } from './config.js';
import { embed, dataTable } from './charts.js';
import { withTrend, viralSpec, betaSpec, dayText, OLD_TREND } from './viral.js';
import { windowTrend, wavePeaks, EDGE_DAYS } from './waves.js';
import { scaleToPeak, compareSpec, addPeaks } from './compare.js';

const DAY = 86400000;
const SHOWN = ['winnipeg-north-end', '2024-25']; // first example: site and season
const day = (d) => Date.parse(d) / DAY;
const num = (v, d = 0) => v.toFixed(d).replace('-', '−');
const years = (dates) => num((day(dates.at(-1)) - day(dates[0])) / 365.25, 1);
const words = ['no', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
const count = (n) => words[n] ?? String(n);
const Count = (n) => count(n).replace(/^./, (c) => c.toUpperCase());

// ─── Pure helpers (exported for tests) ───────────────────────────────────────

export const seriesRows = (s) => s.dates.map((date, i) => ({ date, value: s.y[i], n: s.n[i], sem: s.sem[i], errorLow: s.y[i] - s.sem[i], errorHigh: s.y[i] + s.sem[i] }));
const top = (list) => list.reduce((a, b) => (!a || b.height > a.height ? b : a), null);

// Peak dates of one season by site: first, last and days between them. m: 'window' or 'span'.
export function spread(E, season, m = 'window') {
  const rows = E.seasons.filter((r) => r.season === season).map((r) => ({ site: r.site, peak: top(r[m].full).peak })).sort((a, b) => a.peak.localeCompare(b.peak));
  return { first: rows[0], last: rows.at(-1), days: day(rows.at(-1).peak) - day(rows[0].peak) };
}
export const shown = (E) => E.seasons.find((r) => r.id === SHOWN[0] && r.season === SHOWN[1]);

// Links to the same view on the beta page (current data, so it may differ from the frozen copy drawn here).
export const betaLink = (E) => `beta.html?${new URLSearchParams({ site: E.sars.site, organism: SARS2, from: E.sars.dates[0], to: E.sars.dates.at(-1) })}`;
export const betaCompareLink = (E) => `beta.html?${new URLSearchParams({ c_organism: E.organism, c_sites: E.series.map((s) => s.id).join(','), c_from: E.seasons[0].from, c_to: E.seasons.at(-1).to })}#beta-compare-root`;

// ─── Text ────────────────────────────────────────────────────────────────────

const p = (...t) => `<div class="analysis-text">${t.map((x) => `<p>${x}</p>`).join('')}</div>`;

export function fitText(E) {
  const r = shown(E), s = E.series.find((x) => x.id === r.id), F = r.reach.full, Y = r.reach.year;
  return p(
    'A LOESS trend is built one date at a time. For each date, a small curve is fitted to the surrounding samples, and the height of that curve on the date becomes one point of the trend. The main decision is how much surrounding data to use: more data give a smoother line, and less data give a line that follows each sample. The amount can be set in two ways.',
    `<strong>Span: a share of the samples.</strong> At the dashboard setting for single sites, span ${E.span}, each point uses the nearest ${E.span * 100}% of samples. How many days this covers depends on how long the record is. Influenza A at ${r.site} had ${s.dates.length} samples over ${years(s.dates)} years, of which ${E.span * 100}% is ${F.samples} samples, reaching across ${F.days} days. Had the site been sampled in the ${r.season} season only (${r.n} samples), ${E.span * 100}% would be ${Y.samples} samples, reaching across ${Y.days} days. The same setting therefore smooths the same wave over a period ${num(F.days / Y.days, 1)} times as long.`,
    `<strong>Fixed window: a number of days.</strong> With a ${E.window}-day window, each point uses the samples from ${E.window / 2} days before to ${E.window / 2} days after its date, and the closest count most. This is the same for every site, whether its record covers one year or five.`);
}

export function fitResult(E) {
  const r = shown(E), a = top(r.span.full), b = r.span.year, w = top(r.window.full), v = top(r.window.year), C = E.change, n = E.seasons.length;
  return p(
    `<strong>One season at one site.</strong> With span ${E.span}, the full record gave ${count(r.span.full.length)} wave lasting ${a.dur} days, whereas the 12-month record gave ${count(b.length)} separate waves of ${Math.min(...b.map((x) => x.dur))}–${Math.max(...b.map((x) => x.dur))} days. The samples were identical; only the length of the record differed. With the fixed window, both records gave ${r.window.full.length === 1 && r.window.year.length === 1 ? 'one wave' : 'the same waves'} with ${w.peak === v.peak ? `the same peak date (${dayText(w.peak)})` : `peaks on ${dayText(w.peak)} and ${dayText(v.peak)}`} and a duration of ${w.dur === v.dur ? w.dur : `${w.dur} and ${v.dur}`} days, so the two lines coincide. The samples do not show whether this season truly had one wave or several; the point is that span ${E.span} gives a different answer when only the record length changes.`,
    `<strong>All example sites.</strong> This season was chosen because it shows the effect clearly. The table gives the same comparison for ${n} site-seasons (${E.series.length} sites, two influenza A seasons each). Stability under the fixed window is expected by design, because samples outside the window do not enter the local fits. It shows that sites are treated alike, not that the dates are correct; accuracy was assessed in simulated series.`);
}

export function changeTable(E) {
  const C = E.change, n = E.seasons.length, d = (v) => `${v} d`;
  const rows = [
    ['Change in peak date', d(C.span.peak), d(C.window.peak)], ['Change in onset', d(C.span.onset), d(C.window.onset)], ['Change in duration', d(C.span.dur), d(C.window.dur)],
    ['Duration, full record', d(C.span.durFull), d(C.window.durFull)], ['Duration, 12-month record', d(C.span.durYear), d(C.window.durYear)],
    ['Seasons split into several waves, 12-month record', `${C.span.several[1]} of ${n}`, `${C.window.several[1]} of ${n}`],
  ];
  return `<div class="analysis-table-wrap"><table class="analysis-table"><thead><tr><th>Full record against 12-month record</th><th class="num">Span ${E.span}</th><th class="num">${E.window}-day window</th></tr></thead>
    <tbody>${rows.map(([a, b, c]) => `<tr><td>${a}</td><td class="num">${b}</td><td class="num">${c}</td></tr>`).join('')}</tbody></table></div>
    <p class="analysis-note">Medians over ${n} site-seasons of influenza A; changes are absolute. The highest wave of each season was compared.</p>`;
}

// flu: false alarms and misses for SARS-CoV-2 in simulation (results.json, recommended method).
export function detectText(E, best) {
  const S = E.sars, sure = wavePeaks(seriesRows(S), E.window), not = sure.filter((w) => !w.sure), v = best.viruses['SARS-CoV-2'];
  return p(
    `<strong>Steps.</strong> (1) The trend was fitted with the ${E.window}-day window on the log scale. (2) Every local maximum of the trend was a candidate peak. (3) Candidates were kept if the level at least doubled from the trough before the peak and at least halved after it, and if the peak reached 10% of the highest trend value. (4) Peaks within ${EDGE_DAYS} days of either end of the record, or near a sampling gap of more than 21 days, were left out, because the rise or the decline had not been fully observed. (5) Each remaining peak was checked against a second method, the REML spline, and marked as confirmed if that method had a peak less than 42 days away.`,
    `<strong>Result.</strong> ${Count(sure.length)} waves were found, of which ${count(sure.length - not.length)} were confirmed${not.length ? `; the ${not.length > 1 ? 'peaks' : 'peak'} of ${not.map((w) => dayText(w.date)).join(' and ')} ${not.length > 1 ? 'were' : 'was'} not (hollow diamond)` : ''}. The dashboard's method at span ${E.span}, fitted to the same record (dashed line), gave ${count(S.waves.span.length)} waves, because each point draws on ${Math.round(E.span * S.dates.length)} samples and neighbouring waves merge. The solid trend runs below the average of the samples: averaging on the log scale gives very high samples less weight.`,
    `<strong>Interpretation.</strong> The true number of waves at this site is unknown. In simulated SARS-CoV-2 series, the recommended method detected ${Math.round(v.sens * 100)}% of true waves, and ${Math.round((1 - v.ppv) * 100)}% of the waves it reported were false. Small bumps without a diamond did not meet the two-fold rule; some may be real.`);
}

export function compareText(E, best) {
  const [a, b] = [...new Set(E.seasons.map((r) => r.season))].map((s) => ({ s, ...spread(E, s) })), sd = best.features.peak.sd, two = sd * Math.SQRT2;
  const both = a.first.site === b.last.site ? ` ${a.first.site} peaked first in ${a.s} and last in ${b.s}.` : '';
  return p(
    `<strong>Result.</strong> In ${a.s}, peaks ranged over ${a.days} days, from ${dayText(a.first.peak)} (${a.first.site}) to ${dayText(a.last.peak)} (${a.last.site}). In ${b.s}, they ranged over ${b.days} days, from ${dayText(b.first.peak)} (${b.first.site}) to ${dayText(b.last.peak)} (${b.last.site}).${both}`,
    `<strong>Interpretation.</strong> Two points matter for later analysis against socioeconomic factors. First, each peak date carries an error: its SD was ${num(sd, 1)} d in simulation. If errors at two sites are independent, the SD of the difference between them is √2 times as large (${num(two, 1)} d), so a single pair of sites must differ by about ${Math.round(1.96 * two)} d before the difference exceeds measurement error at the 5% level. Second, ${both ? 'the order of sites changed between seasons' : 'two seasons are too few to establish a stable order of sites'}. Conclusions therefore require many sites and several seasons, not comparisons of individual curves.`);
}

const PEAK_COLS = (E) => [{ key: 'site', label: 'Site' }, ...[...new Set(E.seasons.map((r) => r.season))].flatMap((s) => [{ key: `p${s}`, label: `Peak, ${s}` }, { key: `o${s}`, label: `Onset, ${s}` }])];
const peakRows = (E) => E.series.map((s) => Object.assign({ site: s.site }, ...E.seasons.filter((r) => r.id === s.id).map((r) => { const w = top(r.window.full); return { [`p${r.season}`]: dayText(w.peak), [`o${r.season}`]: dayText(w.onset) }; })));
export function peakTable(E) {
  const cols = PEAK_COLS(E);
  return `<div class="analysis-table-wrap"><table class="analysis-table"><thead><tr>${cols.map((c) => `<th>${c.label}</th>`).join('')}</tr></thead>
    <tbody>${peakRows(E).map((r) => `<tr>${cols.map((c) => `<td>${r[c.key]}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
}

// ─── Charts ──────────────────────────────────────────────────────────────────

// One season drawn twice: trend fitted on the full record and on the season alone, with the peaks of each.
function twiceSpec(E, m, title) {
  const r = shown(E), all = seriesRows(E.series.find((s) => s.id === r.id)), year = all.filter((d) => d.date >= r.from && d.date <= r.to);
  const fit = m === 'span' ? (series) => withTrend(year, series, E.span) : (series) => windowTrend(year, series, E.window);
  const names = ['Fitted to the full record', 'Fitted to these 12 months only'], color = { field: 'fit', type: 'nominal', title: null, scale: { domain: names, range: [PALETTE[0], PALETTE[1]] }, legend: { orient: 'bottom', direction: 'vertical', symbolType: 'stroke', symbolStrokeWidth: 3, labelLimit: 0 } };
  const lines = [all, year].flatMap((s, i) => fit(s).map((d) => ({ date: d.date, trend: d.valueSmooth, fit: names[i] })));
  const peaks = ['full', 'year'].flatMap((k, i) => r[m][k].map((w) => ({ date: w.peak, height: w.height, fit: names[i], dur: w.dur })));
  const x = { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', axis: { title: null, format: '%b %Y', labelOverlap: true, tickCount: 6 } };
  const y = (field) => ({ field, type: 'quantitative', title: `Viral load (${E.series[0].unit.replace(/.*\((.*)\)/, '$1')})`, scale: { zero: true } });
  const date = { field: 'date', type: 'temporal', timeUnit: 'utcyearmonthdate', format: '%b %d, %Y' };
  return {
    width: 'container', height: 300, autosize: { type: 'fit', contains: 'padding' },
    title: { text: title, fontSize: 13, fontWeight: 600, color: '#1f2933' }, description: `${title}: one influenza A season at ${r.site}, trend fitted to the full record and to 12 months`,
    layer: [
      { data: { values: year }, mark: { type: 'point', filled: true, size: 28, color: '#a8b3c4' }, encoding: { x, y: y('value'), tooltip: [{ ...date, title: 'Sample' }, { field: 'value', title: 'Viral load', format: '.3~g' }] } },
      { data: { values: lines }, mark: { type: 'line', interpolate: 'monotone', strokeWidth: 2.5 }, encoding: { x, y: y('trend'), color } },
      {
        data: { values: peaks }, mark: { type: 'point', shape: 'diamond', size: 130, filled: true, stroke: '#ffffff', strokeWidth: 1, opacity: 1 },
        encoding: { x, y: y('height'), color, tooltip: [{ ...date, title: 'Peak' }, { field: 'dur', title: 'Duration (d)' }, { field: 'fit', title: 'Trend' }] },
      },
    ],
  };
}

// The beta graph calls the old trend "Dashboard trend today"; here it is span 0.2 on the full record, so it is named that.
// On phones the unit legend (already on the axis) is dropped, so that the trend legend fits.
function relabel(spec, name, narrow) {
  const layers = (s) => [s, ...(s.layer ?? []).flatMap(layers)];
  for (const { encoding: e } of layers(spec)) {
    const dash = e?.strokeDash;
    if (dash?.scale?.domain) dash.scale = { ...dash.scale, domain: dash.scale.domain.map((d) => (d === OLD_TREND ? name : d)) };
    if (Array.isArray(e?.tooltip)) e.tooltip = e.tooltip.map((t) => (t.title === OLD_TREND ? { ...t, title: name } : t));
    if (narrow && e?.color?.field === 'unit') e.color = { ...e.color, legend: null };
  }
  return spec;
}

function detectSpec(E, narrow) {
  const oldName = `Span ${E.span}, full record`;
  const s = E.sars, all = seriesRows(s), old = withTrend(all, all, E.span), unit = s.unit;
  const rows = windowTrend(all, all, E.window).map((d, i) => ({ ...d, valueOld: old[i].valueSmooth, oldType: oldName }));
  const last = s.dates.at(-1), edge = new Date(Date.parse(last) - EDGE_DAYS * DAY).toISOString().slice(0, 10);
  const spec = viralSpec(rows, { unit, yTitle: unit, narrow, from: s.dates[0], to: last, height: 420 });
  return relabel(betaSpec(spec, { old: true, recent: { from: edge, to: last }, peaks: wavePeaks(all, E.window).map((w) => ({ ...w, text: narrow ? '' : dayText(w.date) })) }), oldName, narrow);
}

function compareSites(E, narrow) {
  const from = E.seasons[0].from, to = E.seasons.at(-1).to, rows = [], peaks = [];
  for (const s of E.series) {
    const all = seriesRows(s), { peak, rows: r } = scaleToPeak(all, { from, to, trend: (v, q) => windowTrend(v, q, E.window) });
    rows.push(...r.map((d) => ({ ...d, site: s.site, unit: s.unit })));
    for (const w of wavePeaks(all, E.window)) if (w.date >= from && w.date <= to) peaks.push({ ...w, site: s.site, value: Math.min(w.height, peak) * 100 / peak });
  }
  return addPeaks(compareSpec(rows, { sites: E.series.map((s) => s.site), yTitle: "% of site's peak", narrow, from, to, height: narrow ? 460 : 400 }), peaks);
}

export async function drawExamples($, E) {
  const narrow = $('wc-ex-detect').clientWidth < 600;
  dataTable($('wc-ex-change-csv'), [{ key: 'site', label: 'Site' }, { key: 'season', label: 'Season' }, { key: 'method', label: 'Method' }, { key: 'record', label: 'Record' }, { key: 'peak', label: 'Peak' }, { key: 'onset', label: 'Onset' }, { key: 'dur', label: 'Duration (d)' }],
    E.seasons.flatMap((r) => ['span', 'window'].flatMap((m) => ['full', 'year'].flatMap((k) => r[m][k].map((w) => ({ site: r.site, season: r.season, method: m === 'span' ? `Span ${E.span}` : `${E.window}-day window`, record: k === 'full' ? 'Full' : '12 months', peak: w.peak, onset: w.onset, dur: w.dur }))))),
    { file: 'wave-characteristics-example-seasons', title: 'All waves found (data table)' });
  await Promise.all([
    embed($('wc-ex-span'), twiceSpec(E, 'span', `Span ${E.span}`)),
    embed($('wc-ex-window'), twiceSpec(E, 'window', `Fixed window, ${E.window} days`)),
    embed($('wc-ex-detect'), detectSpec(E, narrow)),
    embed($('wc-ex-compare'), compareSites(E, narrow)),
  ]);
}
