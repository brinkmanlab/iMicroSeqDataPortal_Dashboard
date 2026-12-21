// LOESS span analysis, post hoc: spans scored on fits restricted to a 12-month display window, as the viral load
// chart draws by default since Full-series LOESS was turned off there (2026-12-21). Methods: README.md, PEAKS.md.
// Input: the frozen snapshot and reference/clinical-peaks.json. Output: public/analysis/loess-span/results-12m.json.
// Usage: node analysis/loess-span/run-window.mjs [snapshot file]   (default: the newest in snapshot/; about a minute)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join, basename } from 'node:path';
import { loessPredict, blockFolds, cvScore, oneSe, median, quantile, rng } from './lib.mjs';
import { SPANS, WINDOWS } from './run.mjs';
import { pairs, peakDay, seasonDays, steadiness, leadFree, closeGroup, score, LEADS, NO_PEAK } from './peaks.mjs';
import { LOESS_SPAN, LOESS_SPAN_AREA } from '../../public/js/config.js';

const OUT = join(import.meta.dirname, '..', '..', 'public', 'analysis', 'loess-span', 'results-12m.json');
const VIEW = 365; // days shown by default on the viral load chart
const MIN_DATES = 30, MIN_NONZERO = 10; // as for whole series (snapshot.mjs)
const BLOCK = 14, K = 10, BOOT = 2000, SEED = 20261221;

// Non-overlapping windows of `days` days ending at the series' last date and going back: [{ lo, hi }] as index
// ranges (inclusive), newest first, kept only with >= minDates dates and >= minNonzero values above 0.
export function views(x, y, { days = VIEW, minDates = MIN_DATES, minNonzero = MIN_NONZERO } = {}) {
  const out = [];
  let end = x.length - 1;
  while (end >= 0) {
    const from = x[end] - days; // window holds dates > from
    let lo = end;
    while (lo > 0 && x[lo - 1] > from) lo--;
    if (end - lo + 1 >= minDates && y.slice(lo, end + 1).filter((v) => v > 0).length >= minNonzero) out.push({ lo, hi: end });
    end = lo - 1;
  }
  return out;
}

// Paired bootstrap over series (clusters) of the mean of per-view differences d; groups: arrays of d per series.
export function clusterBoot(groups, r, n = BOOT) {
  const b = [];
  for (let k = 0; k < n; k++) {
    let s = 0, c = 0;
    for (let g = 0; g < groups.length; g++) { const v = groups[Math.floor(r() * groups.length)]; for (const d of v) { s += d; c++; } }
    b.push(s / c);
  }
  return [quantile(b, 0.025), quantile(b, 0.975)];
}

const sig = (v, d = 3) => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(d)));
const argmin = (a) => a.reduce((bi, v, i) => (v < a[bi] ? i : bi), 0);
const r2 = (v) => (v == null || !Number.isFinite(v) || v >= NO_PEAK / 2 ? null : Math.round(v * 100) / 100);

if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const dir = join(import.meta.dirname, 'snapshot');
  const snapPath = process.argv[2] || join(dir, readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort().at(-1));
  const snap = JSON.parse(gunzipSync(readFileSync(snapPath)));
  const current = { site: LOESS_SPAN, combined: LOESS_SPAN_AREA };
  const t0 = Date.now();

  // 1. Cross-validation within each 12-month view.
  const V = [];
  snap.series.forEach((s, si) => {
    for (const v of views(s.x, s.y)) {
      const x = s.x.slice(v.lo, v.hi + 1), y = s.y.slice(v.lo, v.hi + 1);
      const folds = blockFolds(x, { block: BLOCK, k: K });
      const span = SPANS.map((sp) => cvScore(x, y, folds, (a, b, c) => loessPredict(a, b, c, { span: sp }).fit, K));
      const win = WINDOWS.map((w) => cvScore(x, y, folds, (a, b, c) => loessPredict(a, b, c, { window: w }).fit, K));
      V.push({ si, kind: s.kind, dates: x.length, newest: v.hi === s.x.length - 1, span, win });
    }
  });
  console.log(`${V.length} views from ${new Set(V.map((v) => v.si)).size} series, ${Math.round((Date.now() - t0) / 1000)} s`);

  const out = {
    ranAt: new Date().toISOString(), dataAsOf: snap.generatedAt, snapshot: basename(snapPath),
    settings: { viewDays: VIEW, minDates: MIN_DATES, minNonzero: MIN_NONZERO, block: BLOCK, folds: K, spans: SPANS, windows: WINDOWS },
    current, span: {}, window: {},
  };
  for (const kind of ['site', 'combined']) {
    const vs = V.filter((v) => v.kind === kind);
    const floor = vs.map((v) => Math.min(...[...v.span, ...v.win].map((c) => c.mse).filter((m) => m > 0)));
    const zones = vs.map((v) => oneSe(SPANS.map((sp, j) => ({ value: sp, ...v.span[j] }))));
    const curve = SPANS.map((sp, j) => ({
      value: sp, median: sig(median(vs.map((v, n) => v.span[j].mse / floor[n])), 4),
      inZone: sig(zones.filter((z) => z.inZone.has(sp)).length / vs.length),
    }));
    const rec = curve.reduce((b, p) => (p.inZone > b.inZone || (p.inZone === b.inZone && p.median < b.median) ? p : b));
    const cur = current[kind];
    // Recommended minus default: share of views where each is within 1 SE; bootstrap resamples series, not views.
    const by = new Map();
    vs.forEach((v, n) => (by.get(v.si) || by.set(v.si, []).get(v.si)).push(Number(zones[n].inZone.has(rec.value)) - Number(zones[n].inZone.has(cur))));
    const d = [...by.values()];
    const diff = d.flat().reduce((a, b) => a + b, 0) / d.flat().length;
    const diffCi = clusterBoot(d, rng(SEED)).map((v) => sig(v));
    out.span[kind] = {
      views: vs.length, series: by.size, newestViews: vs.filter((v) => v.newest).length, datesMedian: median(vs.map((v) => v.dates)),
      curve, recommended: rec.value, recommendedInZone: rec.inZone, currentInZone: curve.find((p) => p.value === cur).inZone,
      diff: sig(diff), diffCi, tied: rec.value === cur || (diffCi[0] <= 0 && diffCi[1] >= 0),
      zoneWidthMedian: sig(median(zones.map((z) => z.zone[1] - z.zone[0]))),
      bestSpanCounts: SPANS.map((sp) => zones.filter((z) => z.best === sp).length),
      // Sensitivity: the most recent view of each series only (what the chart shows on opening).
      newestInZone: SPANS.map((sp) => { const z = zones.filter((_, n) => vs[n].newest); return sig(z.filter((q) => q.inZone.has(sp)).length / z.length); }),
    };
    // One global span against one global window in days (relative error, lower is better).
    const wCurve = WINDOWS.map((w, j) => median(vs.map((v, n) => v.win[j].mse / floor[n])));
    const fb = argmin(curve.map((p) => p.median)), wb = argmin(wCurve);
    const sRel = vs.map((v, n) => v.span[fb].mse / floor[n]), wRel = vs.map((v, n) => v.win[wb].mse / floor[n]);
    out.window[kind] = {
      bestSpan: SPANS[fb], bestWindow: WINDOWS[wb],
      spanRel: { median: sig(median(sRel)), p90: sig(quantile(sRel, 0.9)) }, windowRel: { median: sig(median(wRel)), p90: sig(quantile(wRel, 0.9)) },
      curve: WINDOWS.map((w, j) => ({ value: w, median: sig(wCurve[j], 4) })),
    };
  }

  // 2. Clinical peaks, each fitted only on a 365-day window: the season for influenza and RSV, centred on the clinical
  // peak for SARS-CoV-2. Same pairs, search windows and scores as peaks.mjs.
  const ref = JSON.parse(readFileSync(join(import.meta.dirname, 'reference', 'clinical-peaks.json'), 'utf8'));
  const peaks = ref.peaks.map((row) => Object.fromEntries(ref.fields.map((f, i) => [f, row[i]])));
  const all = pairs(snap.series, peaks);
  const settings = [...SPANS.map((v) => ({ type: 'span', value: v, opts: { span: v } })), ...WINDOWS.map((v) => ({ type: 'window', value: v, opts: { window: v } }))];
  const offs = all.map((p) => {
    const s = snap.series[p.si];
    const [a, b] = p.virus === 'SARS-CoV-2' ? [p.clinical - 182, p.clinical + 182] : seasonDays(p.season);
    const keep = s.x.map((d, i) => (d >= a && d <= b ? i : -1)).filter((i) => i >= 0);
    const x = keep.map((i) => s.x[i]), y = keep.map((i) => s.y[i]);
    return settings.map((st) => {
      const pk = x.length >= 4 ? peakDay(x, y, p.from, p.to, st.opts) : null;
      return pk == null ? null : { off: pk.day - p.clinical, edge: pk.edge };
    });
  });
  out.clinical = { pairs: all.length, series: new Set(all.map((p) => p.si)).size, results: [] };
  for (const kind of ['site', 'combined']) {
    for (const virus of ['Influenza A', 'Influenza B', 'RSV', 'SARS-CoV-2']) {
      const idx = all.map((p, i) => i).filter((i) => all[i].kind === kind && all[i].virus === virus);
      if (!idx.length) continue;
      const rows = settings.map((st, j) => {
        const by = new Map();
        for (const i of idx) if (offs[i][j] != null) (by.get(all[i].si) || by.set(all[i].si, []).get(all[i].si)).push(offs[i][j]);
        const items = [...by.values()];
        const groups = items.map((g) => g.map((o) => o.off));
        const lf = leadFree(items, rng(SEED + 1000 + j));
        const sc = score(groups.flat(), groups);
        return {
          type: st.type, value: st.value, medianOffset: r2(sc.medianOffset), edge: r2(items.flat().filter((o) => o.edge).length / items.flat().length),
          consistency: r2(lf.consistency), consistencyCi: lf.consistencyCi?.map(r2),
        };
      });
      const spans = rows.filter((x) => x.type === 'span');
      const steady = closeGroup(spans, (x) => x.consistency, (x) => x.consistencyCi);
      const wins = rows.filter((x) => x.type === 'window' && x.consistency != null);
      const bw = wins.length ? wins.reduce((b, x) => (x.consistency < b.consistency ? x : b)) : null;
      out.clinical.results.push({
        kind, virus, pairs: idx.length, series: new Set(idx.map((i) => all[i].si)).size,
        steadiest: steady.best, steadyGroup: steady.group, currentSteady: steady.group.includes(current[kind]),
        atDefault: spans.find((x) => x.value === current[kind]), bestWindow: bw && { value: bw.value, consistency: bw.consistency }, rows,
        // By season: MAD at the default and at the most consistent span (a season with two waves can favour a curve that merges them).
        bySeason: [...new Set(idx.map((i) => all[i].season))].sort().map((season) => {
          const ii = idx.filter((i) => all[i].season === season);
          const at = (v) => { const j = settings.findIndex((st) => st.type === 'span' && st.value === v); return r2(steadiness(ii.map((i) => offs[i][j]).filter(Boolean))); };
          return { season, pairs: ii.length, atDefault: at(current[kind]), atSteadiest: steady.best == null ? null : at(steady.best) };
        }),
      });
    }
  }
  writeFileSync(OUT, JSON.stringify(out));
  console.log(`-> public/analysis/loess-span/results-12m.json (${Math.round((Date.now() - t0) / 1000)} s)`);
  for (const [k, s] of Object.entries(out.span)) {
    console.log(`${k}: ${s.views} views / ${s.series} series, median ${s.datesMedian} dates; recommended ${s.recommended} (${s.recommendedInZone}), default ${current[k]} (${s.currentInZone}); diff ${s.diff} [${s.diffCi}]${s.tied ? ' tie' : ''}; zone width ${s.zoneWidthMedian}`);
    console.log(`   inZone: ${s.curve.map((p) => `${p.value}:${p.inZone}`).join(' ')}`);
    console.log(`   window: best span ${out.window[k].bestSpan} rel ${JSON.stringify(out.window[k].spanRel)}; best window ${out.window[k].bestWindow} d rel ${JSON.stringify(out.window[k].windowRel)}`);
  }
  for (const r of out.clinical.results) {
    console.log(`${r.kind.padEnd(8)} ${r.virus.padEnd(11)} ${String(r.pairs).padStart(4)} | steadiest ${r.steadiest} group ${r.steadyGroup.join(' ')} | default MAD ${r.atDefault.consistency} [${r.atDefault.consistencyCi}] off ${r.atDefault.medianOffset} edge ${r.atDefault.edge}${r.currentSteady ? '' : ' DEFAULT OUT'} | window ${r.bestWindow?.value} (${r.bestWindow?.consistency})`);
  }
}
