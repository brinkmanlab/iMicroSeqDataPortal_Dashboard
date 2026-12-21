// LOESS span analysis, external check: which span puts the wastewater trend's peak closest in time to the clinical
// laboratory peak (PHAC RVDSS % positive)? Rules, fixed before comparing: PEAKS.md (same folder).
// Input: the frozen snapshot and reference/clinical-peaks.json. Output: public/analysis/loess-span/peaks.json.
// Usage: node analysis/loess-span/peaks.mjs [snapshot file]   (default: the newest in snapshot/)
//        node analysis/loess-span/peaks.mjs --clinical        (rebuild reference/clinical-peaks.json from the saved PHAC files)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { loessPredict, median, quantile, rng } from './lib.mjs';
import { SPANS, WINDOWS } from './run.mjs';
import { LOESS_SPAN, LOESS_SPAN_AREA } from '../../public/js/config.js';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, 'public', 'analysis', 'loess-span', 'peaks.json');
const SEED = 20261221;
const COVER_WEEKS = 6; // data needed in each of the 6 weeks before and after the clinical peak
const MIN_SEASON_DATES = 12;
const SARS_WINDOW = 42; // days either side of a SARS-CoV-2 clinical wave peak
const NEAR = 14; // "close" = within this many days
const BOOT = 2000;

// Snapshot organism -> clinical virus name.
export const VIRUS = {
  'Influenza A virus': 'Influenza A',
  'Influenza B virus': 'Influenza B',
  'Respiratory syncytial virus': 'RSV',
  'Severe acute respiratory syndrome coronavirus 2': 'SARS-CoV-2',
};
// Where a province has no clinical peaks of its own for a virus, its PHAC region's.
export const REGION = {
  Alberta: 'Prairies', Saskatchewan: 'Prairies', Manitoba: 'Prairies',
  'New Brunswick': 'Atlantic', 'Newfoundland and Labrador': 'Atlantic', 'Nova Scotia': 'Atlantic', 'Prince Edward Island': 'Atlantic',
  Yukon: 'Territories',
};

export const day = (iso) => Math.round(Date.parse(iso) / 86400000);
export const iso = (d) => new Date(d * 86400000).toISOString().slice(0, 10);

// Clinical peaks for a series' province and virus: its own if it has any for that virus, else its region's.
export function peaksFor(peaks, province, virus) {
  const own = peaks.filter((p) => p.geo === province && p.virus === virus);
  if (own.length) return own;
  return REGION[province] ? peaks.filter((p) => p.geo === REGION[province] && p.virus === virus) : [];
}

// Season "2023-24" -> [first day, last day] (late August to late August).
export function seasonDays(season) {
  const y = Number(season.slice(0, 4));
  return [day(`${y}-08-27`), day(`${y + 1}-08-26`)];
}

// Does the series have a date in each of the COVER_WEEKS weeks before and after day p?
export function covers(x, p, weeks = COVER_WEEKS) {
  for (let w = -weeks; w < weeks; w++) {
    const lo = p + 7 * w, hi = lo + 7;
    if (!x.some((d) => d >= lo && d < hi)) return false;
  }
  return true;
}

// Day of the highest fitted value between from and to (within the data's range; no extrapolation), and whether it sits on
// an end of that range (the curve has no peak inside it, only a slope).
export function peakDay(x, y, from, to, opts) {
  const a = Math.max(from, x[0]), b = Math.min(to, x[x.length - 1]);
  if (a > b) return null;
  const grid = [];
  for (let d = a; d <= b; d++) grid.push(d);
  const fit = loessPredict(x, y, grid, opts).fit;
  let bi = 0;
  for (let i = 1; i < fit.length; i++) if (fit[i] > fit[bi]) bi = i;
  return { day: grid[bi], edge: bi === 0 || bi === grid.length - 1 };
}

// Every (series, clinical peak) pair the rules allow, with the window to search.
export function pairs(series, peaks) {
  const out = [];
  series.forEach((s, si) => {
    const virus = VIRUS[s.organism];
    if (!virus || (s.kind === 'combined' && s.city)) return; // combined: province series only
    for (const p of peaksFor(peaks, s.province, virus)) {
      const pd = day(p.peakDate);
      if (!covers(s.x, pd)) continue;
      let from, to;
      if (virus === 'SARS-CoV-2') [from, to] = [pd - SARS_WINDOW, pd + SARS_WINDOW];
      else {
        [from, to] = seasonDays(p.season);
        if (s.x.filter((d) => d >= from && d <= to).length < MIN_SEASON_DATES) continue;
      }
      out.push({ si, virus, kind: s.kind, geo: p.geo, season: p.season, clinical: pd, from, to });
    }
  });
  return out;
}

// Median absolute deviation around the values' own median: how steady the lead or lag is, whatever its size.
export const mad = (v) => { const m = median(v); return median(v.map((x) => Math.abs(x - m))); };

// 95% bootstrap interval of stat(values), resampling whole series (groups), not pairs.
export function bootCi(groups, stat, r) {
  if (!r || groups.length < 2) return undefined;
  const b = [];
  for (let k = 0; k < BOOT; k++) {
    const a = [];
    for (let g = 0; g < groups.length; g++) a.push(...groups[Math.floor(r() * groups.length)]);
    b.push(stat(a));
  }
  return [quantile(b, 0.025), quantile(b, 0.975)];
}

export const LEADS = [0, -7, -14, -21]; // expected wastewater lead, days (negative = wastewater first)

// Consistency of items {off, edge}: median absolute deviation of the offsets around the median offset of the pairs
// with a real peak. A pair whose curve has no peak in the window (edge) has no lead to be steady about, so it counts as
// an infinitely large deviation: a span with no peak in half the pairs or more scores NO_PEAK (null in peaks.json).
// NO_PEAK is finite because sorting by a - b fails on Infinity - Infinity.
export const NO_PEAK = 1e6;
export function steadiness(items) {
  const real = items.filter((o) => !o.edge).map((o) => o.off);
  if (!real.length) return NO_PEAK;
  const m = median(real);
  return median(items.map((o) => (o.edge ? NO_PEAK : Math.abs(o.off - m))));
}

// Lead-agnostic and lead-shifted scores for one setting. items: {off, edge} grouped by series.
export function leadFree(items, r) {
  const offs = items.map((g) => g.map((o) => o.off));
  return {
    consistency: steadiness(items.flat()),
    consistencyCi: bootCi(items, steadiness, r),
    shifted: LEADS.map((L) => median(offs.flat().map((v) => Math.abs(v - L)))),
    shiftedCi: LEADS.map((L) => bootCi(offs.map((g) => g.map((v) => v - L)), (a) => median(a.map(Math.abs)), r)),
  };
}

// Spans as good as the lowest score: within the lowest one's 95% interval.
export function closeGroup(rows, get, getCi) {
  const pool = rows.filter((x) => get(x) != null);
  if (!pool.length) return { best: null, group: [] };
  const best = pool.reduce((b, x) => (get(x) < get(b) ? x : b));
  const hi = getCi(best)?.[1] ?? get(best);
  return { best: best.value, group: pool.filter((x) => get(x) <= hi).map((x) => x.value) };
}

// Offsets (wastewater - clinical, days) -> summary. boot: offsets grouped by series, for the interval.
export function score(offsets, groups, r) {
  const abs = offsets.map(Math.abs);
  const med = median(offsets);
  const out = {
    pairs: offsets.length, series: groups.length,
    medianOffset: median(offsets), medianAbs: median(abs),
    near: abs.filter((v) => v <= NEAR).length / abs.length,
    spread: median(offsets.map((v) => Math.abs(v - med))),
  };
  if (r && groups.length > 1) {
    const b = [];
    for (let k = 0; k < BOOT; k++) {
      const a = [];
      for (let g = 0; g < groups.length; g++) a.push(...groups[Math.floor(r() * groups.length)].map(Math.abs));
      b.push(median(a));
    }
    out.medianAbsCi = [quantile(b, 0.025), quantile(b, 0.975)];
  }
  return out;
}

// ─── Clinical peaks from PHAC's weekly files (rules: PEAKS.md) ────────────────

export const RVD_FILES = ['2023-24', '2024-25', '2025-26'].map((s) => `RVD_WeeklyData_${s}.csv`);
const GEOS = ['Alberta', 'British Columbia', 'Manitoba', 'Saskatchewan', 'Ontario', 'Quebec', 'New Brunswick', 'Newfoundland and Labrador',
  'Nova Scotia', 'Prince Edward Island', 'Yukon', 'Territories', 'Prairies', 'Atlantic', 'Canada'];

// CSV text (region,province,week,weekorder,year,date,virus,tests,detections,percentpositive) -> rows; "N/A" -> NaN.
export function parseRvd(text) {
  const [head, ...lines] = text.trim().split(/\r?\n/);
  const h = head.split(',');
  const col = (name) => h.indexOf(name);
  return lines.map((l) => l.split(',')).map((c) => ({ province: c[col('province')], date: c[col('date')], virus: c[col('virus')], tests: Number(c[col('tests')]), det: Number(c[col('detections')]) }));
}

// Season of a week-ending date: weeks ending from 27 August on belong to the next season.
export function seasonOf(date) {
  const y = Number(date.slice(0, 4)), m = Number(date.slice(5, 7)), d = Number(date.slice(8, 10));
  const s = m > 8 || (m === 8 && d >= 27) ? y : y - 1;
  return `${s}-${String(s + 1).slice(2)}`;
}

// Every peak that passes the rules, as rows in the order of clinical-peaks.json's fields.
export function clinicalPeaks(rows) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const out = [];
  for (const geo of GEOS) for (const virus of ['Influenza A', 'Influenza B', 'RSV', 'SARS-CoV-2']) {
    const g = rows.filter((r) => r.province === geo && r.virus === virus).sort((a, b) => (a.date < b.date ? -1 : 1));
    const ok = g.map((r) => Number.isFinite(r.tests) && Number.isFinite(r.det));
    if (!ok.some(Boolean)) continue;
    // % positive pooled over the week and its neighbours (at least 2 valid weeks).
    const pooled = g.map((r, i) => {
      let T = 0, D = 0, n = 0;
      for (let j = i - 1; j <= i + 1; j++) if (j >= 0 && j < g.length && ok[j]) { T += g[j].tests; D += g[j].det; n++; }
      return n >= 2 && T > 0 ? (100 * D) / T : NaN;
    });
    const row = (i) => [geo, virus, seasonOf(g[i].date), g[i].date, iso(day(g[i].date) - 3), r1(pooled[i]), g[i].tests, g[i].det];
    if (virus !== 'SARS-CoV-2') {
      for (const s of [...new Set(g.map((r) => seasonOf(r.date)))]) {
        let bi = -1;
        g.forEach((r, i) => { if (seasonOf(r.date) === s && Number.isFinite(pooled[i]) && (bi < 0 || pooled[i] > pooled[bi])) bi = i; });
        if (bi >= 0 && pooled[bi] >= 3 && g[bi].tests >= 100 && g[bi].det >= 20) out.push(row(bi));
      }
    } else {
      for (let i = 0; i < g.length; i++) {
        const v = pooled[i];
        if (!Number.isFinite(v) || v < 5) continue;
        let max = true;
        for (let j = Math.max(0, i - 6); j <= Math.min(g.length - 1, i + 6); j++) if (j !== i && pooled[j] > v) max = false;
        if (!max) continue;
        const before = pooled.slice(Math.max(0, i - 8), i).filter(Number.isFinite);
        if (before.length >= 4 && v >= 1.5 * Math.min(...before) && g[i].tests >= 100 && i + 6 < g.length) out.push(row(i));
      }
    }
  }
  return out;
}

const r2 = (v) => (v == null || !Number.isFinite(v) || v >= NO_PEAK / 2 ? null : Math.round(v * 100) / 100);
const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? v.map(r2) : typeof v === 'number' ? r2(v) : v]));

if (process.argv[1] && import.meta.filename === process.argv[1] && process.argv[2] === '--clinical') {
  // Rebuild reference/clinical-peaks.json from the saved PHAC files, keeping its header.
  const refDir = join(import.meta.dirname, 'reference');
  const file = join(refDir, 'clinical-peaks.json');
  const ref = JSON.parse(readFileSync(file, 'utf8'));
  const rows = RVD_FILES.flatMap((f) => parseRvd(readFileSync(join(refDir, f), 'utf8')));
  const peaks = clinicalPeaks(rows);
  const same = JSON.stringify(peaks) === JSON.stringify(ref.peaks);
  ref.peaks = peaks;
  const line = (v) => JSON.stringify(v).replace(/","/g, '", "').replace(/,(?=[\d"])/g, ', ').replace(/, ,/g, ',');
  const head = ['about', 'sources', 'readOn', 'fields'].map((k) => `  "${k}": ${k === 'sources' ? `[\n${ref.sources.map((s) => `    ${JSON.stringify(s)}`).join(',\n')}\n  ]` : line(ref[k])}`);
  writeFileSync(file, `{\n${head.join(',\n')},\n  "peaks": [\n${peaks.map((p) => `    ${line(p)}`).join(',\n')}\n  ]\n}\n`);
  console.log(`${peaks.length} clinical peaks -> analysis/loess-span/reference/clinical-peaks.json (${same ? 'unchanged' : 'CHANGED'})`);
} else if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const dir = join(import.meta.dirname, 'snapshot');
  const snapPath = process.argv[2] || join(dir, readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort().at(-1));
  const snap = JSON.parse(gunzipSync(readFileSync(snapPath)));
  const ref = JSON.parse(readFileSync(join(import.meta.dirname, 'reference', 'clinical-peaks.json'), 'utf8'));
  const peaks = ref.peaks.map((row) => Object.fromEntries(ref.fields.map((f, i) => [f, row[i]])));
  const all = pairs(snap.series, peaks);
  const settings = [...SPANS.map((v) => ({ type: 'span', value: v, opts: { span: v } })), ...WINDOWS.map((v) => ({ type: 'window', value: v, opts: { window: v } }))];
  console.log(`${all.length} pairs from ${new Set(all.map((p) => p.si)).size} series; fitting ${settings.length} settings`);
  // Offset of every pair at every setting.
  const offs = all.map((p) => {
    const s = snap.series[p.si];
    return settings.map((st) => {
      const d = peakDay(s.x, s.y, p.from, p.to, st.opts);
      return d == null ? null : { off: d.day - p.clinical, edge: d.edge };
    });
  });
  const out = {
    ranAt: new Date().toISOString(), dataAsOf: snap.generatedAt, clinicalSources: ref.sources, clinicalReadOn: ref.readOn,
    current: { site: LOESS_SPAN, combined: LOESS_SPAN_AREA }, near: NEAR, coverWeeks: COVER_WEEKS, sarsWindow: SARS_WINDOW,
    counts: { pairs: all.length, series: new Set(all.map((p) => p.si)).size, clinicalPeaks: peaks.filter((p) => p.geo !== 'Canada').length },
    results: [],
  };
  const viruses = ['Influenza A', 'Influenza B', 'RSV', 'SARS-CoV-2', 'All'];
  for (const kind of ['site', 'combined']) {
    for (const virus of viruses) {
      const idx = all.map((p, i) => i).filter((i) => all[i].kind === kind && (virus === 'All' || all[i].virus === virus));
      if (!idx.length) continue;
      const rows = settings.map((st, j) => {
        const r = rng(SEED + j);
        const by = new Map();
        for (const i of idx) if (offs[i][j] != null) (by.get(all[i].si) || by.set(all[i].si, []).get(all[i].si)).push(offs[i][j]);
        const items = [...by.values()];
        const groups = items.map((g) => g.map((o) => o.off));
        // Share of pairs where the curve has no peak in the window (its highest point is on the window's edge).
        const edge = items.flat().filter((o) => o.edge).length / items.flat().length;
        const s = score(groups.flat(), groups, r);
        const lf = leadFree(items, rng(SEED + 1000 + j));
        return {
          type: st.type, value: st.value, ...round({ ...s, edge }),
          consistency: r2(lf.consistency), consistencyCi: lf.consistencyCi?.map(r2),
          shifted: lf.shifted.map(r2), shiftedCi: lf.shiftedCi.map((c, k) => (k === 0 ? s.medianAbsCi : c)?.map(r2)),
        };
      });
      const spans = rows.filter((x) => x.type === 'span');
      const cur = out.current[kind];
      // Main score: steadiest lead or lag (lowest consistency; a missing peak counts against it).
      const steady = closeGroup(spans, (x) => x.consistency, (x) => x.consistencyCi);
      // Sensitivity: closest after allowing for an expected lead of L days (L = 0 is the plain "days off" score).
      const byLead = LEADS.map((L, k) => ({ lead: L, ...closeGroup(spans, (x) => x.shifted[k], (x) => x.shiftedCi[k]) }))
        .map((g) => ({ ...g, currentIn: g.group.includes(cur) }));
      const bestGroup = byLead[0].group;
      out.results.push({
        kind, virus, pairs: idx.length, series: new Set(idx.map((i) => all[i].si)).size,
        steadiest: steady.best, steadyGroup: steady.group, currentSteady: steady.group.includes(cur),
        best: byLead[0].best, bestGroup, currentInBest: bestGroup.includes(cur), byLead, rows,
      });
    }
  }
  // Every pair at the current default, for the page's table and for checking by hand.
  const cur = (k) => settings.findIndex((st) => st.type === 'span' && st.value === out.current[k]);
  out.pairsAtDefault = all.map((p, i) => {
    const s = snap.series[p.si];
    return { kind: p.kind, label: [s.site, s.city, s.province].filter((v) => v && v !== '(blank)').join(', '), virus: p.virus, gene: s.gene, unit: s.unit, geo: p.geo, season: p.season, clinical: iso(p.clinical), offset: offs[i][cur(p.kind)]?.off ?? null, edge: offs[i][cur(p.kind)]?.edge ?? null };
  });
  writeFileSync(OUT, JSON.stringify(out));
  console.log('-> public/analysis/loess-span/peaks.json');
  for (const r of out.results) {
    const at = (v) => r.rows.find((x) => x.type === 'span' && x.value === v);
    const c = at(out.current[r.kind]);
    const offs = r.rows.filter((x) => x.type === 'span' && x.value <= 0.5).map((x) => `${x.value}:${x.medianOffset}`).join(' ');
    console.log(`${r.kind.padEnd(8)} ${r.virus.padEnd(11)} ${String(r.pairs).padStart(4)} pairs | steadiest ${r.steadiest} (MAD ${at(r.steadiest)?.consistency}), group ${r.steadyGroup.join(' ')} | default ${out.current[r.kind]}: MAD ${c.consistency} [${c.consistencyCi}] no peak ${c.edge}${r.currentSteady ? '' : '  DEFAULT OUT'}`);
    console.log(`         leads: ${r.byLead.map((g) => `L${g.lead}: best ${g.best} group ${g.group.join(' ')}${g.currentIn ? '' : ' (default out)'}`).join(' | ')}`);
    console.log(`         median offset by span: ${offs}`);
  }
}