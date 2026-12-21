// LOESS span analysis: which span predicts viral load data the curve has not seen, and does any other
// smoother beat LOESS by enough to matter? Method and how to read the results: README.md (same folder).
// Input: a frozen snapshot (snapshot.mjs). Output: public/analysis/loess-span/results.json and series.csv, and this
// analysis' entry in public/analysis/index.json.
// Usage: node analysis/loess-span/run.mjs [snapshot file]   (default: the newest in snapshot/; a few minutes)
//        node analysis/loess-span/run.mjs --summary         (redo only the summary from raw/, seconds)
import { readFileSync, writeFileSync, mkdirSync, readdirSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join, basename, dirname } from 'node:path';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import {
  loessPredict, robustLoessPredict, logLoessPredict, whittakerPredict, rollingPredict,
  blockFolds, cvScore, infoCriteria, oneSe, median, quantile, rng, gauss,
} from './lib.mjs';
import { LOESS_SPAN, LOESS_SPAN_AREA } from '../../public/js/config.js';

const ROOT = join(import.meta.dirname, '..', '..');
const OUT = join(ROOT, 'public', 'analysis', 'loess-span');

// ─── Settings (all decided before looking at results; see PLAN.md) ──────────

export const SPANS = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8, 0.9, 1];
export const WINDOWS = [14, 21, 28, 42, 56, 70, 84, 112, 140, 168, 224, 280, 365]; // days
const LAMBDAS = Array.from({ length: 19 }, (_, i) => 10 ** (1 + i / 2));
const ROLLS = [7, 14, 21, 28, 42, 56];
const BLOCK = 14; // days per held-out block (main analysis)
const BLOCKS = [1, 7, 14, 28]; // sensitivity check: 1 day = ordinary 10-fold cross-validation
const K = 10; // folds
const REVISION_DAYS = 28; // edge check: how much the latest trend moves once this many more days arrive
const SWITCH_GAIN = 0.10; // an alternative must cut held-out error by at least 10%...
const SWITCH_SHARE = 0.5; // ...in more than half the series, and be no worse at peaks
const SIM_ORGS = ['Severe acute respiratory syndrome coronavirus 2', 'Influenza A virus', 'Influenza B virus', 'Respiratory syncytial virus'];
const SIM_MIN_DATES = 100;
const SEED = 20261221;
// This analysis' entry in public/analysis/index.json (the list on /analysis), added or updated by write().
const ENTRY = {
  id: 'loess-span',
  title: 'Selection of the LOESS span for wastewater viral load trend lines',
  summary: 'Blocked cross-validation of LOESS spans and fixed windows across all viral load series, with simulated peak timing, end-point revision, alternative smoothers and comparison with clinical laboratory peaks.',
};

export const METHODS = {
  loess2: { label: 'LOESS, degree 2 (dashboard)', param: 'span', grid: SPANS, predict: (x, y, xs, v) => loessPredict(x, y, xs, { span: v }).fit },
  window2: { label: 'LOESS, degree 2, fixed window in days', param: 'window (days)', grid: WINDOWS, predict: (x, y, xs, v) => loessPredict(x, y, xs, { window: v }).fit },
  loess1: { label: 'LOESS, degree 1', param: 'span', grid: SPANS, predict: (x, y, xs, v) => loessPredict(x, y, xs, { span: v, degree: 1 }).fit },
  robust: { label: 'Robust LOESS (outliers down-weighted)', param: 'span', grid: SPANS, predict: (x, y, xs, v) => robustLoessPredict(x, y, xs, { span: v }).fit },
  log: { label: 'LOESS on the log scale', param: 'span', grid: SPANS, predict: (x, y, xs, v) => logLoessPredict(x, y, xs, { span: v }).fit },
  whittaker: { label: 'Penalized smoother (smoothing spline)', param: 'smoothing (log10 lambda)', grid: LAMBDAS, predict: (x, y, xs, v) => whittakerPredict(x, y, xs, { lambda: v }).fit },
  rolling: { label: 'Centred rolling mean', param: 'window (days)', grid: ROLLS, predict: (x, y, xs, v) => rollingPredict(x, y, xs, { window: v }).fit },
};
const shown = (m, v) => (m === 'whittaker' ? Math.round(Math.log10(v) * 10) / 10 : v);

// ─── Per-series work (runs in worker threads) ───────────────────────────────

// Plain predictions at x0 only, from data up to `upto`.
const at = (m, s, upto, x0, v) => {
  const k = s.x.findLastIndex((d) => d <= upto) + 1;
  return METHODS[m].predict(s.x.slice(0, k), s.y.slice(0, k), [x0], v)[0];
};

// How much the trend at a date moves once REVISION_DAYS more data arrive, relative to the series mean.
function revision(s, m, v) {
  const last = s.x[s.x.length - 1], mean = s.y.reduce((a, b) => a + b, 0) / s.y.length;
  const out = [];
  let next = last - 365;
  for (let i = 0; i < s.x.length; i++) {
    const t = s.x[i];
    if (t < next || t > last - REVISION_DAYS || i < 29) continue;
    next = t + 28;
    const a = at(m, s, t, t, v), b = at(m, s, t + REVISION_DAYS, t, v);
    if (Number.isFinite(a) && Number.isFinite(b) && mean > 0) out.push(Math.abs(a - b) / mean);
  }
  return out.length ? out.reduce((p, q) => p + q, 0) / out.length : null;
}

// Fit on one replicate per date, score against another replicate of the same date (site series only).
function replicateCheck(s, r) {
  const keep = s.reps.map((v, i) => (v && v.length >= 2 ? i : -1)).filter((i) => i >= 0);
  if (keep.length < 30) return null;
  const x = keep.map((i) => s.x[i]), a = [], b = [];
  for (const i of keep) {
    const v = s.reps[i], p = Math.floor(r() * v.length);
    let q = Math.floor(r() * (v.length - 1));
    if (q >= p) q++;
    a.push(v[p]); b.push(v[q]);
  }
  const mse = SPANS.map((span) => {
    const f = loessPredict(x, a, x, { span }).fit;
    return f.reduce((acc, fv, i) => acc + (fv - b[i]) ** 2, 0) / x.length;
  });
  return { n: x.length, best: SPANS[mse.indexOf(Math.min(...mse))] };
}

// Simulated series at the real series' dates, with known truth: waves (yearly for flu and RSV, every 3 to 7
// months for SARS-CoV-2) times multiplicative noise as large as the series' own, plus occasional spikes.
function simulate(s, sigma, rho, r) {
  const x0 = s.x[0], x1 = s.x[s.x.length - 1];
  const sars = s.organism === SIM_ORGS[0];
  const waves = [];
  for (let c = x0 - r() * 200; c < x1 + 60;) {
    waves.push({ c, sd: sars ? 15 + r() * 25 : 15 + r() * 20, h: Math.exp(0.6 * gauss(r)) });
    c += sars ? 100 + r() * 100 : 335 + r() * 60;
  }
  const hMed = median(waves.map((w) => w.h));
  const truth = (t) => 0.02 * hMed + waves.reduce((a, w) => a + w.h * Math.exp(-0.5 * ((t - w.c) / w.sd) ** 2), 0);
  // Noise correlated from one sample to the next as much as the real series' (rho), same spread (sigma).
  let e = gauss(r);
  const y = s.x.map((t, i) => {
    if (i) e = rho * e + Math.sqrt(1 - rho * rho) * gauss(r);
    let v = truth(t) * Math.exp(sigma * e - (sigma * sigma) / 2);
    if (r() < 0.03) v *= Math.exp(2 * Math.abs(gauss(r)));
    return v;
  });
  return { y, truth, waves };
}

function simCheck(s, best, r) {
  // Noise as large as this series': spread of log(data / trend) at the series' best span, for values above 0.
  const fit = loessPredict(s.x, s.y, s.x, { span: best }).fit;
  const lr = s.y.map((v, i) => (v > 0 && fit[i] > 0 ? Math.log(v / fit[i]) : NaN)).filter(Number.isFinite);
  const m = lr.reduce((a, b) => a + b, 0) / lr.length;
  const sigma = Math.min(1.5, Math.max(0.2, Math.sqrt(lr.reduce((a, b) => a + (b - m) ** 2, 0) / Math.max(1, lr.length - 1))));
  // Lag-1 correlation of those residuals between consecutive samples (both above 0), kept within 0 to 0.9.
  let num = 0, den = 0;
  const lres = s.y.map((v, i) => (v > 0 && fit[i] > 0 ? Math.log(v / fit[i]) - m : NaN));
  for (let i = 1; i < lres.length; i++) if (Number.isFinite(lres[i]) && Number.isFinite(lres[i - 1])) num += lres[i] * lres[i - 1];
  for (const v of lres) if (Number.isFinite(v)) den += v * v;
  const rho = Math.min(0.9, Math.max(0, den > 0 ? num / den : 0));
  const sim = simulate(s, sigma, rho, r);
  const grid = [];
  for (let t = s.x[0]; t <= s.x[s.x.length - 1]; t++) grid.push(t);
  const tv = grid.map(sim.truth);
  const tMean = tv.reduce((a, b) => a + b, 0) / tv.length;
  const hMax = Math.max(...tv);
  // Peaks: the truth's highest day within 45 days of each wave centre, if over 20% of the highest peak
  // and the data has a date within 14 days of it.
  const peaks = [];
  for (const w of sim.waves) {
    let bi = -1;
    for (let i = 0; i < grid.length; i++) if (Math.abs(grid[i] - w.c) <= 45 && (bi < 0 || tv[i] > tv[bi])) bi = i;
    if (bi < 0 || tv[bi] < 0.2 * hMax || peaks.includes(bi)) continue;
    if (!s.x.some((d) => Math.abs(d - grid[bi]) <= 14)) continue;
    peaks.push(bi);
  }
  const out = {};
  for (const [name, M] of Object.entries(METHODS)) {
    out[name] = M.grid.map((v) => {
      const f = M.predict(s.x, sim.y, grid, v);
      let se = 0;
      for (let i = 0; i < grid.length; i++) se += (f[i] - tv[i]) ** 2;
      const dt = [], dh = [];
      for (const p of peaks) {
        let bi = -1;
        for (let i = 0; i < grid.length; i++) if (Math.abs(grid[i] - grid[p]) <= 45 && (bi < 0 || f[i] > f[bi])) bi = i;
        dt.push(Math.abs(grid[bi] - grid[p]));
        dh.push(f[bi] > 0 ? Math.abs(Math.log(f[bi] / tv[p])) : Math.log(100));
      }
      return { rmse: Math.sqrt(se / grid.length) / tMean, dt: dt.length ? median(dt) : null, dh: dh.length ? median(dh) : null };
    });
  }
  // Does blocked cross-validation on the noisy data pick the span that is truly closest to the truth?
  // Each block size is tried, to see which one picks spans closest to the truth.
  const truthErr = out.loess2.map((o) => o.rmse);
  const oracle = argmin(truthErr);
  const blocks = BLOCKS.map((block) => {
    const folds = blockFolds(s.x, { block, k: K });
    const cv = SPANS.map((span) => cvScore(s.x, sim.y, folds, (a, b, c) => METHODS.loess2.predict(a, b, c, span), K).mse);
    const cvBest = argmin(cv);
    return { block, cvBest: SPANS[cvBest], regret: truthErr[cvBest] / truthErr[oracle] };
  });
  const main = blocks.find((b) => b.block === BLOCK);
  return { sigma, rho, peaks: peaks.length, methods: out, cvBest: main.cvBest, oracle: SPANS[oracle], regret: main.regret, blocks };
}

function analyse(s, index) {
  const r = rng(SEED + index);
  const folds = blockFolds(s.x, { block: BLOCK, k: K });
  const cv = {};
  for (const [name, M] of Object.entries(METHODS)) {
    cv[name] = M.grid.map((v) => cvScore(s.x, s.y, folds, (a, b, c) => M.predict(a, b, c, v), K));
  }
  const ic = SPANS.map((span) => infoCriteria(s.x, s.y, { span }));
  const blocks = BLOCKS.map((block) => (block === BLOCK ? cv.loess2
    : SPANS.map((span) => cvScore(s.x, s.y, blockFolds(s.x, { block, k: K }), (a, b, c) => METHODS.loess2.predict(a, b, c, span), K))));
  const rev = {};
  for (const [name, M] of Object.entries(METHODS)) rev[name] = M.grid.map((v) => revision(s, name, v));
  const z = oneSe(SPANS.map((v, i) => ({ value: v, ...cv.loess2[i] })));
  const out = { cv, blocks: blocks.map((b) => b.map((c) => ({ mse: c.mse, se: c.se }))), ic: { gcv: SPANS[argmin(ic.map((c) => c.gcv))], aicc: SPANS[argmin(ic.map((c) => c.aicc))] }, rev };
  if (s.reps) out.rep = replicateCheck(s, r);
  if (s.kind === 'site' && SIM_ORGS.includes(s.organism) && s.x.length >= SIM_MIN_DATES) out.sim = simCheck(s, z.best, r);
  return out;
}
const argmin = (a) => a.reduce((bi, v, i) => (v < a[bi] ? i : bi), 0);

if (!isMainThread) {
  const { series, indexes } = workerData;
  for (const i of indexes) parentPort.postMessage({ i, result: analyse(series[i], i) });
}

// ─── Main thread: run workers, then summarise ───────────────────────────────

const sig = (v, d = 4) => (v == null || !Number.isFinite(v) ? null : Number(v.toPrecision(d)));
const label = (s) => [s.site, s.city, s.province].filter((v) => v && v !== '(blank)').join(', ') || s.province;

function summarise(snap, series, results) {
  const groups = Object.fromEntries(['site', 'combined'].map((k) => [k, series.map((s, i) => i).filter((i) => series[i].kind === k)]));
  const kinds = Object.keys(groups).filter((k) => groups[k].length);
  // Relative error: each setting's held-out error / the lowest held-out error any method reached on that series.
  const floor = results.map((r) => Math.min(...Object.values(r.cv).flatMap((a) => a.map((c) => c.mse)).filter((v) => v > 0)));
  const rel = (i, m, j) => results[i].cv[m][j].mse / floor[i];
  const methodCurve = (m, idx) => METHODS[m].grid.map((v, j) => {
    const r = idx.map((i) => rel(i, m, j));
    return { value: shown(m, v), median: sig(median(r)), p25: sig(quantile(r, 0.25)), p75: sig(quantile(r, 0.75)), p90: sig(quantile(r, 0.9)) };
  });
  const globalBest = (m, idx) => {
    const c = methodCurve(m, idx);
    return argmin(c.map((p) => p.median));
  };

  const out = {
    title: ENTRY.title,
    ranAt: new Date().toISOString(),
    dataAsOf: snap.generatedAt,
    snapshot: basename(snapshotPath),
    settings: { spans: SPANS, windows: WINDOWS, block: BLOCK, folds: K, revisionDays: REVISION_DAYS, switchGain: SWITCH_GAIN, switchShare: SWITCH_SHARE, minDates: snap.minDates, minNonzero: snap.minNonzero },
    current: { site: LOESS_SPAN, combined: LOESS_SPAN_AREA },
    counts: { series: series.length, site: groups.site.length, combined: groups.combined.length },
  };

  // 1. Span curves and recommendation, per kind.
  out.span = {};
  for (const k of kinds) {
    const idx = groups[k];
    const zones = idx.map((i) => oneSe(SPANS.map((v, j) => ({ value: v, ...results[i].cv.loess2[j] }))));
    const curve = methodCurve('loess2', idx).map((p, j) => ({ ...p, inZone: sig(zones.filter((z) => z.inZone.has(SPANS[j])).length / idx.length, 3) }));
    const best = SPANS[argmin(curve.map((p) => p.median))];
    // Recommended: the span that is within one standard error of each series' best in the most series
    // (ties: the one with the lower median relative error).
    const rec = curve.reduce((b, p) => (p.inZone > b.inZone || (p.inZone === b.inZone && p.median < b.median) ? p : b));
    const cur = curve.find((p) => p.value === out.current[k]);
    const bestSpans = zones.map((z) => z.best);
    // Is the recommended span really better than the current default, or a tie? Paired bootstrap over series
    // of the difference in the share of series where each is as good as the best (95% interval).
    const r = rng(SEED);
    const recI = SPANS.indexOf(rec.value), curV = out.current[k];
    const d = zones.map((z) => Number(z.inZone.has(SPANS[recI])) - Number(z.inZone.has(curV)));
    const boots = Array.from({ length: 2000 }, () => {
      let t = 0;
      for (let n = 0; n < d.length; n++) t += d[Math.floor(r() * d.length)];
      return t / d.length;
    });
    const diffCi = [sig(quantile(boots, 0.025), 3), sig(quantile(boots, 0.975), 3)];
    out.span[k] = {
      curve, lowestMedian: best, recommended: rec.value, diff: sig(d.reduce((a, b) => a + b, 0) / d.length, 3), diffCi,
      tied: rec.value === curV || (diffCi[0] <= 0 && diffCi[1] >= 0), recommendedInZone: rec.inZone, currentInZone: cur?.inZone ?? null,
      currentMedian: cur?.median ?? null, recommendedMedian: rec.median,
      bestSpanCounts: SPANS.map((v) => bestSpans.filter((b) => b === v).length),
      zoneWidthMedian: sig(median(zones.map((z) => z.zone[1] - z.zone[0])), 3),
      gcvCounts: SPANS.map((v) => idx.filter((i) => results[i].ic.gcv === v).length),
      aiccCounts: SPANS.map((v) => idx.filter((i) => results[i].ic.aicc === v).length),
      byOrganism: Object.entries(groupBy(idx, (i) => series[i].organism)).map(([org, ii]) => {
        const c = methodCurve('loess2', ii);
        const zz = ii.map((i) => zones[idx.indexOf(i)]);
        const inZone = SPANS.map((v) => zz.filter((z) => z.inZone.has(v)).length / ii.length);
        const wc = methodCurve('window2', ii);
        const days = median(ii.map((i) => series[i].x[series[i].x.length - 1] - series[i].x[0]));
        return {
          organism: org, series: ii.length, days, lowestMedian: SPANS[argmin(c.map((p) => p.median))], recommended: SPANS[inZone.indexOf(Math.max(...inZone))],
          inZone: inZone.map((v) => sig(v, 3)), bestWindow: WINDOWS[argmin(wc.map((p) => p.median))],
        };
      }).sort((a, b) => b.series - a.series),
    };
  }

  // 2. Fraction of points versus fixed window in days: if one global setting is used for every series, how far
  // from each series' own best is it? (relative error, lower is better)
  out.window = {};
  for (const k of kinds) {
    const idx = groups[k];
    const fb = globalBest('loess2', idx), wb = globalBest('window2', idx);
    const span = idx.map((i) => rel(i, 'loess2', fb)), win = idx.map((i) => rel(i, 'window2', wb));
    const days = idx.map((i) => series[i].x[series[i].x.length - 1] - series[i].x[0]);
    const bestSpan = idx.map((i) => SPANS[argmin(results[i].cv.loess2.map((c) => c.mse))]);
    const bestWin = idx.map((i) => WINDOWS[argmin(results[i].cv.window2.map((c) => c.mse))]);
    out.window[k] = {
      curve: methodCurve('window2', idx), bestSpan: SPANS[fb], bestWindow: WINDOWS[wb],
      spanRel: { median: sig(median(span)), p90: sig(quantile(span, 0.9)) },
      windowRel: { median: sig(median(win)), p90: sig(quantile(win, 0.9)) },
      windowBetterShare: sig(idx.filter((_, j) => win[j] < span[j]).length / idx.length, 3),
      // Rank correlation of the best setting with series length in days: a fraction that has to shrink as
      // series grow (negative) means the right amount of smoothing is really a length of time.
      spanVsLength: sig(spearman(bestSpan, days), 3),
      windowVsLength: sig(spearman(bestWin, days), 3),
      seriesDaysMedian: median(days),
      spanWindowDays: sig(SPANS[fb] * median(days), 3),
    };
  }

  // 3. Benchmarks: every method at its own best global setting, against LOESS degree 2 at its best global span.
  const simIdx = results.map((r, i) => (r.sim ? i : -1)).filter((i) => i >= 0);
  const simSummary = (m, j) => {
    const v = simIdx.map((i) => results[i].sim.methods[m][j]);
    return { rmse: sig(median(v.map((o) => o.rmse)), 3), peakDays: sig(median(v.map((o) => o.dt)), 3), peakHeight: sig(median(v.map((o) => o.dh)), 3) };
  };
  out.benchmarks = {};
  for (const k of kinds) {
    const idx = groups[k];
    const base = globalBest('loess2', idx);
    out.benchmarks[k] = Object.keys(METHODS).map((m) => {
      const j = globalBest(m, idx);
      const ratio = idx.map((i) => results[i].cv[m][j].mse / results[i].cv.loess2[base].mse);
      const ratioLog = idx.map((i) => results[i].cv[m][j].msle / results[i].cv.loess2[base].msle);
      const sim = simSummary(m, j), simBase = simSummary('loess2', SPANS.indexOf(SPANS[base]));
      const better = idx.filter((_, n) => ratio[n] <= 1 - SWITCH_GAIN).length / idx.length;
      const peaksOk = sim.peakDays <= simBase.peakDays && sim.peakHeight <= simBase.peakHeight * 1.05;
      return {
        method: m, label: METHODS[m].label, param: METHODS[m].param, setting: shown(m, METHODS[m].grid[j]),
        medianRatio: sig(median(ratio), 3), shareBetter10: sig(better, 3), medianRatioLog: sig(median(ratioLog), 3),
        revision: sig(median(idx.map((i) => results[i].rev[m][j])), 3),
        sim: k === 'site' ? sim : null,
        passes: m !== 'loess2' && median(ratio) <= 1 - SWITCH_GAIN && better > SWITCH_SHARE && (k !== 'site' || peaksOk),
      };
    });
  }

  // 4. Edge stability, per span (single sites).
  out.revision = SPANS.map((v, j) => ({ span: v, median: sig(median(groups.site.map((i) => results[i].rev.loess2[j])), 3) }));

  // 5. Simulation: truth known.
  out.sim = {
    series: simIdx.length, peaks: simIdx.reduce((a, i) => a + results[i].sim.peaks, 0),
    sigmaMedian: sig(median(simIdx.map((i) => results[i].sim.sigma)), 3),
    curve: SPANS.map((v, j) => ({ span: v, ...simSummary('loess2', j) })),
    oracleCounts: SPANS.map((v) => simIdx.filter((i) => results[i].sim.oracle === v).length),
    cvCounts: SPANS.map((v) => simIdx.filter((i) => results[i].sim.cvBest === v).length),
    cvRegretMedian: sig(median(simIdx.map((i) => results[i].sim.regret)), 3),
    cvRegretP90: sig(quantile(simIdx.map((i) => results[i].sim.regret), 0.9), 3),
  };

  out.sim.rhoMedian = sig(median(simIdx.map((i) => results[i].sim.rho)), 3);
  out.sim.blocks = BLOCKS.map((block, b) => {
    const reg = simIdx.map((i) => results[i].sim.blocks[b].regret);
    return { block, regretMedian: sig(median(reg), 3), regretMean: sig(reg.reduce((p, q) => p + q, 0) / reg.length, 3), regretP90: sig(quantile(reg, 0.9), 3) };
  });

  // Block-size sensitivity on the real data: the recommended span (same rule as above) with each block size.
  out.blocks = {};
  for (const k of kinds) {
    const idx = groups[k];
    out.blocks[k] = BLOCKS.map((block, b) => {
      const zones = idx.map((i) => oneSe(SPANS.map((v, j) => ({ value: v, ...results[i].blocks[b][j] }))));
      const inZone = SPANS.map((v) => zones.filter((z) => z.inZone.has(v)).length / idx.length);
      const med = SPANS.map((v, j) => median(idx.map((i) => results[i].blocks[b][j].mse / Math.min(...results[i].blocks[b].map((c) => c.mse)))));
      const best = Math.max(...inZone);
      const rec = SPANS.findIndex((v, j) => inZone[j] === best && med[j] === Math.min(...med.filter((_, q) => inZone[q] === best)));
      return { block, recommended: SPANS[rec], inZone: inZone.map((v) => sig(v, 3)), medianRel: med.map((v) => sig(v, 3)) };
    });
  }

  // 6. Replicate split (site series with two or more values on 30+ dates).
  const repIdx = results.map((r, i) => (r.rep ? i : -1)).filter((i) => i >= 0);
  out.replicate = { series: repIdx.length, bestCounts: SPANS.map((v) => repIdx.filter((i) => results[i].rep.best === v).length) };

  // 7. Per series, for the site lookup.
  out.series = series.map((s, i) => {
    const z = oneSe(SPANS.map((v, j) => ({ value: v, ...results[i].cv.loess2[j] })));
    const m0 = Math.min(...results[i].cv.loess2.map((c) => c.mse));
    return {
      kind: s.kind, id: s.id, label: label(s), province: s.province, organism: s.organism, gene: s.gene, unit: s.unit,
      dates: s.x.length, first: s.dates[0], last: s.dates[s.dates.length - 1],
      best: z.best, zone: z.zone, inZone: SPANS.map((v) => (z.inZone.has(v) ? 1 : 0)), rel: results[i].cv.loess2.map((c) => sig(c.mse / m0, 3)),
      se: sig(results[i].cv.loess2[SPANS.indexOf(z.best)].se / m0, 3),
      bestWindow: WINDOWS[argmin(results[i].cv.window2.map((c) => c.mse))],
      gcv: results[i].ic.gcv, aicc: results[i].ic.aicc, replicate: results[i].rep?.best ?? null,
    };
  });
  return out;
}

const groupBy = (a, f) => a.reduce((m, v) => ((m[f(v)] ||= []).push(v), m), {});
function ranks(a) {
  const idx = a.map((v, i) => i).sort((p, q) => a[p] - a[q]);
  const r = new Array(a.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && a[idx[j + 1]] === a[idx[i]]) j++;
    for (let k = i; k <= j; k++) r[idx[k]] = (i + j) / 2;
    i = j + 1;
  }
  return r;
}
function spearman(a, b) {
  const ra = ranks(a), rb = ranks(b), n = a.length;
  const ma = ra.reduce((p, q) => p + q, 0) / n, mb = rb.reduce((p, q) => p + q, 0) / n;
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}

function toCsv(res) {
  const head = ['kind', 'label', 'province', 'organism', 'gene', 'unit', 'dates', 'first', 'last', 'best_span', 'zone_low', 'zone_high', 'best_window_days', 'gcv_span', 'aicc_span', 'replicate_span', ...SPANS.map((v) => `rel_err_${v}`)];
  const q = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  return [head.join(','), ...res.series.map((s) => [s.kind, s.label, s.province, s.organism, s.gene, s.unit, s.dates, s.first, s.last, s.best, s.zone[0], s.zone[1], s.bestWindow, s.gcv, s.aicc, s.replicate, ...s.rel].map(q).join(','))].join('\n') + '\n';
}

let snapshotPath;
if (isMainThread && process.argv[1] && import.meta.filename === process.argv[1]) {
  const dir = join(import.meta.dirname, 'snapshot');
  snapshotPath = process.argv.slice(2).find((a) => !a.startsWith('--')) || join(dir, readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort().at(-1));
  const snap = JSON.parse(gunzipSync(readFileSync(snapshotPath)));
  const series = snap.series;
  const limit = Number(process.env.LIMIT) || series.length; // LIMIT=50 for a quick trial run
  // Per-series results are kept (raw/), so `--summary` can redo the summary without rerunning every fit.
  const rawPath = join(import.meta.dirname, 'raw', basename(snapshotPath));
  if (process.argv.includes('--summary')) {
    // JSON stores a failed fit's NaN as null; read it back as NaN, never as 0.
    const results = JSON.parse(gunzipSync(readFileSync(rawPath)), (k, v) => (v === null && ['mse', 'se', 'msle'].includes(k) ? NaN : v));
    write(summarise(snap, series, results));
    process.exit(0);
  }
  const order = series.map((s, i) => i).slice(0, limit).sort((a, b) => series[b].x.length - series[a].x.length);
  const threads = Math.max(1, Math.min(availableParallelism(), 8));
  const buckets = Array.from({ length: threads }, () => []);
  order.forEach((i, n) => buckets[n % threads].push(i)); // largest first, dealt round-robin
  const results = new Array(series.length);
  let done = 0;
  const t0 = Date.now();
  await Promise.all(buckets.map((indexes) => new Promise((resolve, reject) => {
    const w = new Worker(import.meta.filename, { workerData: { series, indexes } });
    w.on('message', ({ i, result }) => {
      results[i] = result;
      if (++done % 25 === 0) console.log(`${done}/${limit} series, ${Math.round((Date.now() - t0) / 1000)} s`);
    });
    w.on('error', reject);
    w.on('exit', resolve);
  })));
  console.log(`fits done in ${Math.round((Date.now() - t0) / 1000)} s`);
  if (limit === series.length) {
    mkdirSync(dirname(rawPath), { recursive: true });
    writeFileSync(rawPath, gzipSync(JSON.stringify(results)));
  }
  write(summarise(snap, series.slice(0, limit), results.slice(0, limit)));
}

function write(res) {
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, 'results.json'), JSON.stringify(res));
  writeFileSync(join(OUT, 'series.csv'), toCsv(res));
  const indexPath = join(OUT, '..', 'index.json');
  let list = [];
  try { list = JSON.parse(readFileSync(indexPath, 'utf8')); } catch { /* first analysis */ }
  const entry = { ...ENTRY, dataAsOf: res.dataAsOf, ranAt: res.ranAt };
  const at = list.findIndex((a) => a.id === ENTRY.id);
  if (at >= 0) list[at] = entry; else list.push(entry);
  writeFileSync(indexPath, `${JSON.stringify(list, null, 2)}\n`);
  console.log('-> public/analysis/loess-span/results.json, series.csv; public/analysis/index.json');
  for (const [k, sp] of Object.entries(res.span)) {
    console.log(`${k}: recommended ${sp.recommended} (as good as the best in ${sp.recommendedInZone} of series), current ${res.current[k]} (${sp.currentInZone}); difference ${sp.diff} [${sp.diffCi}]${sp.tied ? ', a tie' : ''}`);
  }
}
