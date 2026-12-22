// Wave characteristics analysis: which smoother and setting recover the onset, peak and duration of waves, and comparably
// between sites? Plan: PLAN.md; methods and results: README.md. Input: the loess-span snapshot and PHAC files.
// Output: public/analysis/wave-characteristics/results.json and this analysis' entry in public/analysis/index.json.
// Usage: node analysis/wave-characteristics/run.mjs            (about 2 minutes)
//        node analysis/wave-characteristics/run.mjs --reuse    (keep the tuning stage from raw/, redo the rest)
import { readFileSync, writeFileSync, mkdirSync, readdirSync, existsSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { quantile, median, rng, gauss } from '../loess-span/lib.mjs';
import { parseRvd, RVD_FILES, VIRUS, pairs as clinicalPairs, mad, seasonDays } from '../loess-span/peaks.mjs';
import { METHODS, waves, compare, covered, daily, offset, remlFit, draw } from './lib.mjs';
import { simulate, siteNoise, clinicalCurves } from './sim.mjs';

const HERE = import.meta.dirname, SPAN_DIR = join(HERE, '..', 'loess-span');
const PUB = join(HERE, '..', '..', 'public', 'analysis');
const SEED = 20261222, SETS = ['S1', 'S2', 'S3'], FOLDS = [1.5, 2, 3], KAPPAS = [0.003, 0.01, 0.03, 0.1], CUT = 42;
const ALT_CUTS = [28, 84], TUNE_REPS = 3, TEST_REPS = 10, BOOT = 2000, PM = 'Pepper mild mottle virus';
const ENTRY = {
  id: 'wave-characteristics',
  title: 'Recovery of epidemic wave characteristics from wastewater viral load series',
  summary: 'Test of whether the trend lines date epidemic waves correctly, and in the same way at every site. LOESS and nine alternative smoothers were compared on simulated series with known waves and checked on observed series, with worked examples.',
};

// ─── Input, shared by all threads ────────────────────────────────────────────
function load() {
  const dir = join(SPAN_DIR, 'snapshot');
  const file = readdirSync(dir).filter((f) => f.endsWith('.json.gz')).sort().at(-1);
  const snap = JSON.parse(gunzipSync(readFileSync(join(dir, file))));
  const curves = clinicalCurves(RVD_FILES.flatMap((f) => parseRvd(readFileSync(join(SPAN_DIR, 'reference', f), 'utf8'))));
  const ref = JSON.parse(readFileSync(join(SPAN_DIR, 'reference', 'clinical-peaks.json'), 'utf8'));
  const peaks = ref.peaks.map((row) => Object.fromEntries(ref.fields.map((f, i) => [f, row[i]])));
  const pm = new Map(snap.series.filter((s) => s.kind === 'site' && s.organism === PM && s.x.at(-1) - s.x[0] >= 365).map((s) => [s.id, s]));
  const long = (s) => s.x.length >= 60 && s.x.at(-1) - s.x[0] >= 365;
  const sites = snap.series.filter((s) => s.kind === 'site' && VIRUS[s.organism] && long(s));
  // Random halves by site, so all series of a site fall in the same half.
  const r = rng(SEED), ids = [...new Set(sites.map((s) => s.id))].sort();
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const tune = new Set(ids.slice(0, ids.length >> 1));
  return { file, snap, curves, peaks, pm, sites, tune };
}
const key = (c) => `${c.m}|${c.v}|${c.k ?? ''}`;
const CONFIGS = Object.entries(METHODS).flatMap(([m, M]) => (M.log ? KAPPAS : [null]).flatMap((k) => M.grid.map((v) => ({ m, v, k }))));
const fit = (c, x, y) => METHODS[c.m].fit(x, y, c.v, c.k);
const ctx = (D, s) => ({ curves: D.curves, pmmov: D.pm.get(s.id), noise: siteNoise(s) });
const trueWaves = (sim) => waves(daily(sim.x[0], sim.x.at(-1)).map(sim.truth), sim.x[0], 2);
const thin = (x, y) => { // one sample per 7-day period: the first
  const k = [];
  let next = -Infinity;
  x.forEach((t, i) => { if (t >= next) { k.push(i); next = x[0] + 7 * (Math.floor((t - x[0]) / 7) + 1); } });
  return [k.map((i) => x[i]), k.map((i) => y[i])];
};
const medGap = (x) => median(x.slice(1).map((d, i) => d - x[i]));
const r2 = (v) => (Number.isFinite(v) ? Math.round(v * 100) / 100 : null);

// ─── Stage 1: every configuration on simulated series (both halves) ──────────
// -> per series and set, for each configuration x fold: [cost, true waves, missed, false].
function stage1(D, i) {
  const s = D.sites[i], C = ctx(D, s), out = {};
  SETS.forEach((set, q) => {
    const acc = CONFIGS.map(() => FOLDS.map(() => [0, 0, 0, 0]));
    let any = false;
    for (let rep = 0; rep < TUNE_REPS; rep++) {
      const sim = simulate(set, s, C, rng(SEED + 1000 * i + 100 * q + rep));
      if (!sim) break;
      any = true;
      const T = trueWaves(sim), ok = covered(sim.x);
      CONFIGS.forEach((c, j) => {
        const f = fit(c, sim.x, sim.y);
        FOLDS.forEach((P, p) => {
          const R = compare(T, waves(f, sim.x[0], P), ok, CUT), a = acc[j][p];
          a[0] += R.cost; a[1] += R.n; a[2] += R.miss; a[3] += R.extra;
        });
      });
    }
    if (any) out[set] = acc.map((a) => a.map((v) => v.map(r2)));
  });
  return out;
}

// ─── Stage 2: chosen configurations, in detail ───────────────────────────────
const diffs = (R) => R.pairs.map(([t, f]) => [f.peak - t.peak, f.on25 - t.on25, f.on50 - t.on50, f.mid - t.mid, f.dur - t.dur, Math.log(f.height / t.height)].map(r2));
const brief = (R) => ({ cost: r2(R.cost), n: R.n, miss: R.miss, extra: R.extra, d: diffs(R) });

function stage2(D, i, chosen) {
  const s = D.sites[i], C = ctx(D, s), out = { sim: [], real: null };
  if (!D.tune.has(s.id)) {
    SETS.forEach((set, q) => {
      for (let rep = 0; rep < TEST_REPS; rep++) {
        const r = rng(SEED + 5e6 + 1000 * i + 100 * q + rep), sim = simulate(set, s, C, r);
        if (!sim) break;
        const T = trueWaves(sim), ok = covered(sim.x), row = { set, noise: C.noise.sigma, gap: medGap(sim.x), full: {}, weekly: null, year: null, ci: null };
        const dense = medGap(sim.x) <= 3.5, [wx, wy] = thin(sim.x, sim.y), okW = covered(wx);
        const last = sim.x.at(-1) - 365, k0 = sim.x.findIndex((t) => t > last), long = sim.x.at(-1) - sim.x[0] >= 730;
        if (dense) { row.weekly = {}; row.fullW = {}; }
        if (long) { row.year = {}; row.fullY = {}; }
        for (const c of chosen) {
          const W = waves(fit(c, sim.x, sim.y), sim.x[0], c.P);
          row.full[c.id] = { ...brief(compare(T, W, ok, CUT)), alt: ALT_CUTS.map((cut) => { const R = compare(T, W, ok, cut); return [r2(R.cost), R.n]; }) };
          const only = (o) => (d) => ok(d) && o(d);
          if (dense) { // same truth and noise, weekly instead: waves covered by both
            const inW = W.filter((w) => w.peak >= wx[0] && w.peak <= wx.at(-1));
            row.fullW[c.id] = brief(compare(T, inW, only(okW), CUT));
            row.weekly[c.id] = brief(compare(T, waves(fit(c, wx, wy), wx[0], c.P), only(okW), CUT));
          }
          if (long) { // same data, last 365 days only
            const x = sim.x.slice(k0), y = sim.y.slice(k0), okY = covered(x);
            row.fullY[c.id] = brief(compare(T, W, only(okY), CUT));
            row.year[c.id] = brief(compare(T, waves(fit(c, x, y), x[0], c.P), only(okY), CUT));
          }
        }
        if (rep === 0) row.ci = intervals(sim, T, ok, chosen.find((c) => c.m === 'reml'), r);
        out.sim.push(row);
      }
    });
  }
  return out;
}

// 95% intervals of peak dates from posterior draws of the REML spline: does the truth fall inside?
function intervals(sim, T, ok, c, r) {
  if (!c) return [];
  const m = sim.x.at(-1) - sim.x[0] + 1, o = offset(sim.y, c.k), F = remlFit(sim.x, sim.y.map((v) => Math.log(v + o)), sim.x[0], m, 10 ** c.v);
  const W = waves(F.f.map((v) => Math.max(0, Math.exp(v) - o)), sim.x[0], c.P), R = compare(T, W, ok, CUT);
  const draws = Array.from({ length: 200 }, () => draw(F, () => gauss(r)));
  return R.pairs.map(([t, w]) => {
    const a = Math.floor(w.on50 - sim.x[0]) - 21, b = Math.ceil(w.off50 - sim.x[0]) + 21, p = draws.map((d) => {
      let k = Math.max(0, a);
      for (let i = k; i <= Math.min(m - 1, b); i++) if (d[i] > d[k]) k = i;
      return sim.x[0] + k;
    });
    const lo = quantile(p, 0.025), hi = quantile(p, 0.975);
    return { in: t.peak >= lo && t.peak <= hi, width: r2(hi - lo) };
  });
}

// Highest covered wave of a season (late August to late August): [peak, onset 25%, onset 50%, mid, duration], or null.
const SEASONAL = new Set(['Influenza A', 'Influenza B', 'RSV']);
const SEASONS = ['2022-23', '2023-24', '2024-25', '2025-26'].map(seasonDays);
function largest(W, [a, b], ok) {
  const v = W.filter((w) => w.peak >= a && w.peak <= b && ok(w.peak));
  if (!v.length) return null;
  const w = v.reduce((p, q) => (q.height > p.height ? q : p));
  return [w.peak, w.on25, w.on50, w.mid, w.dur].map(r2);
}

// Observed series: repeatability without a known truth.
function observed(s, chosen) {
  const out = { id: s.id, kind: s.kind, virus: VIRUS[s.organism] || 'PMMoV', province: s.province, season: {}, length: s.x.at(-1) - s.x[0], half: {}, thin: null, year: null, waves: {} };
  const A = s.x.map((_, i) => i).filter((i) => i % 2 === 0), B = s.x.map((_, i) => i).filter((i) => i % 2);
  const pick = (k) => [k.map((i) => s.x[i]), k.map((i) => s.y[i])];
  const [ax, ay] = pick(A), [bx, by] = pick(B), ca = covered(ax), cb = covered(bx), full = covered(s.x);
  const dense = medGap(s.x) <= 3.5, [wx, wy] = thin(s.x, s.y), cw = covered(wx);
  const k0 = s.x.findIndex((t) => t > s.x.at(-1) - 365), yx = s.x.slice(k0), yy = s.y.slice(k0), cy = covered(yx), long = s.x.at(-1) - s.x[0] >= 730 && yx.length >= 20;
  if (dense) out.thin = {};
  if (long) out.year = {};
  for (const c of chosen) {
    const w = (x, y) => waves(fit(c, x, y), x[0], c.P), W = w(s.x, s.y);
    const WA = w(ax, ay), WB = w(bx, by);
    out.half[c.id] = brief(compare(WA, WB, (d) => ca(d) && cb(d), CUT));
    if (SEASONAL.has(out.virus) && s.kind === 'site') out.season[c.id] = SEASONS.map((q) => [W, WA, WB].map((v) => largest(v, q, (d) => ca(d) && cb(d))));
    if (dense) out.thin[c.id] = brief(compare(W, w(wx, wy), (d) => full(d) && cw(d), CUT));
    if (long) out.year[c.id] = brief(compare(W, w(yx, yy), (d) => full(d) && cy(d), CUT));
    out.waves[c.id] = W.filter((v) => full(v.peak)).map((v) => [v.peak, v.on50, v.mid, v.dur].map(r2));
  }
  let days = 0;
  for (let d = s.x[0]; d <= s.x.at(-1); d++) if (full(d)) days++;
  out.years = days / 365.25;
  return out;
}

if (!isMainThread) {
  const D = load(), { stage, chosen } = workerData;
  const obs = D.snap.series.filter((s) => (VIRUS[s.organism] || (s.organism === PM && s.kind === 'site')) && s.x.length >= 60 && s.x.at(-1) - s.x[0] >= 365);
  parentPort.on('message', (i) => {
    if (i < 0) process.exit(0);
    parentPort.postMessage({ i, r: stage === 1 ? stage1(D, i) : stage === 2 ? stage2(D, i, chosen) : observed(obs[i], chosen) });
  });
}

async function pool(stage, n, chosen) {
  const res = new Array(n), t0 = Date.now();
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(availableParallelism() - 2, 20)) }, () => new Promise((ok, bad) => {
    // indexes: loess-span/run.mjs, loaded through peaks.mjs, runs its own worker code in any worker; give it nothing to do.
    const w = new Worker(import.meta.filename, { workerData: { stage, chosen, indexes: [] } });
    const give = () => w.postMessage(next < n ? next++ : -1);
    w.on('message', ({ i, r }) => { res[i] = r; give(); });
    w.on('error', bad);
    w.on('exit', ok);
    give();
  })));
  console.log(`stage ${stage}: ${n} series in ${Math.round((Date.now() - t0) / 1000)} s`);
  return res;
}

// ─── Statistics ──────────────────────────────────────────────────────────────
const sum = (a) => a.reduce((p, q) => p + q, 0);
const mean = (a) => sum(a) / a.length;
const sd = (a) => { const m = mean(a); return Math.sqrt(sum(a.map((v) => (v - m) ** 2)) / (a.length - 1)); };
const ci = (b) => [r2(quantile(b, 0.025)), r2(quantile(b, 0.975))];
const total = (rows) => {
  const n = sum(rows.map((o) => o.n)), cost = sum(rows.map((o) => o.cost)), miss = sum(rows.map((o) => o.miss)), extra = sum(rows.map((o) => o.extra));
  return { score: cost / n, sens: (n - miss) / n, ppv: (n - miss) / (n - miss + extra), n };
};
// Between two noisy fits neither is the truth: divide by the mean number of waves in the two.
const agree = (rows) => {
  const g = rows.flatMap((o) => o.d.map((d) => d[0])), k = sum(rows.map((o) => o.d.length + (o.miss + o.extra) / 2));
  return { score: r2(sum(rows.map((o) => o.cost)) / k), matched: r2(g.length / k), sd: r2(sd(g)), bias: r2(mean(g)), waves: Math.round(k) };
};
const FEATURES = ['peak', 'on25', 'on50', 'mid', 'dur', 'height'];
const features = (rows) => {
  const d = rows.flatMap((o) => o.d);
  return Object.fromEntries(FEATURES.map((f, k) => { const v = d.map((e) => e[k]).filter(Number.isFinite); return [f, { bias: r2(mean(v)), sd: r2(sd(v)), mae: r2(median(v.map(Math.abs))) }]; }));
};
// Sites needed for 80% power at a true correlation r, two-sided 5%, when the outcome has reliability lam.
export const sitesNeeded = (lam, r = 0.3) => Math.ceil(3 + ((1.96 + 0.8416) / Math.atanh(r * Math.sqrt(lam))) ** 2);

// Split-half reliability of the date of a site's highest wave of the season, among sites with the same virus and season
// (and province): correlation between the two halves, stepped up to the full series (Spearman-Brown).
const TIMES = ['peak', 'on25', 'on50', 'mid', 'dur'];
function reliability(site, id) {
  const rows = site.flatMap((o) => (o.season[id] || []).map((h, q) => ({ site: o.id, g: `${o.virus}|${q}`, gp: `${o.virus}|${q}|${o.province}`, h })).filter((v) => v.h.every(Boolean)));
  const one = (rs, k, by) => {
    const G = Object.values(Object.groupBy(rs, (v) => v[by])).filter((g) => g.length >= 5), c = [[], [], []];
    for (const g of G) [0, 1, 2].forEach((h) => { const m = mean(g.map((v) => v.h[h][k])); g.forEach((v) => c[h].push(v.h[h][k] - m)); });
    const n = c[0].length, df = n - G.length, S = (a, b) => sum(a.map((v, i) => v * b[i])) / df;
    const r = S(c[1], c[2]) / Math.sqrt(S(c[1], c[1]) * S(c[2], c[2]));
    return { n, sd: Math.sqrt(S(c[0], c[0])), rel: (2 * r) / (1 + r) };
  };
  const ids = Object.values(Object.groupBy(rows, (v) => v.site)), r = rng(SEED + 11);
  const boots = Array.from({ length: 500 }, () => ids.flatMap(() => ids[Math.floor(r() * ids.length)]));
  return Object.fromEntries(['g', 'gp'].map((by) => [by === 'g' ? 'season' : 'province', Object.fromEntries(TIMES.map((f, k) => {
    const e = one(rows, k, by), b = boots.map((q) => one(q, k, by).rel);
    return [f, { n: e.n, sd: r2(e.sd), rel: r2(e.rel), ci: ci(b), sites: sitesNeeded(Math.max(0.01, e.rel)) }];
  }))]));
}

// Observed series: rank correlation of the duration, onset and peak of a season's highest wave (centred on virus and season)
// with the length of the site's record, which should be near 0; interval by bootstrap over sites.
function lengthEffect(site, id) {
  const rows = site.flatMap((o) => (o.season[id] || []).map((h, q) => ({ site: o.id, g: `${o.virus}|${q}`, L: o.length, w: h[0] })).filter((v) => v.w));
  const G = Object.groupBy(rows, (v) => v.g), r = rng(SEED + 13);
  const ids = Object.values(Object.groupBy(rows, (v) => v.site)), boots = Array.from({ length: 500 }, () => ids.flatMap(() => ids[Math.floor(r() * ids.length)]));
  return Object.fromEntries([['peak', 0], ['on50', 2], ['dur', 4]].map(([f, k]) => {
    const mid = Object.fromEntries(Object.entries(G).map(([g, v]) => [g, [median(v.map((o) => o.w[k])), median(v.map((o) => o.L))]]));
    const rho = (rs) => spearman(rs.map((v) => v.w[k] - mid[v.g][0]), rs.map((v) => v.L - mid[v.g][1]));
    return [f, { rho: r2(rho(rows)), ci: ci(boots.map(rho)), n: rows.length }];
  }));
}
function spearman(a, b) {
  const rank = (v) => { const s = [...v].sort((p, q) => p - q), lo = new Map(), n = new Map(); s.forEach((x, i) => { if (!lo.has(x)) lo.set(x, i); n.set(x, (n.get(x) || 0) + 1); }); return v.map((x) => lo.get(x) + (n.get(x) - 1) / 2); };
  const p = rank(a), q = rank(b), mp = mean(p), mq = mean(q);
  return sum(p.map((v, i) => (v - mp) * (q[i] - mq))) / Math.sqrt(sum(p.map((v) => (v - mp) ** 2)) * sum(q.map((v) => (v - mq) ** 2)));
}

async function main() {
  const D = load(), raw = join(HERE, 'raw', 'stage1.json.gz');
  let S1;
  if (process.argv.includes('--reuse') && existsSync(raw)) S1 = JSON.parse(gunzipSync(readFileSync(raw)));
  else { S1 = await pool(1, D.sites.length); mkdirSync(join(HERE, 'raw'), { recursive: true }); writeFileSync(raw, gzipSync(JSON.stringify(S1))); }
  const tuneI = D.sites.map((s, i) => i).filter((i) => D.tune.has(D.sites[i].id));

  // Score per set, then the mean of the three sets (each set counts equally).
  const scoreOf = (idx, j, p) => mean(SETS.map((set) => { let c = 0, n = 0; for (const i of idx) { const a = S1[i][set]?.[j][p]; if (a) { c += a[0]; n += a[1]; } } return c / n; }));
  const bestFold = (idx, j) => FOLDS.map((P, p) => [scoreOf(idx, j, p), P]).reduce((a, b) => (b[0] < a[0] ? b : a));
  const all = CONFIGS.map((c, j) => { const [score, P] = bestFold(tuneI, j); return { ...c, P, score }; });
  const curves = {}, picks = {};
  for (const m of Object.keys(METHODS)) {
    const mine = all.filter((c) => c.m === m);
    picks[m] = mine.reduce((a, b) => (b.score < a.score ? b : a));
    curves[m] = METHODS[m].grid.map((v) => { const b = mine.filter((c) => c.v === v).reduce((a, c) => (c.score < a.score ? c : a)); return { v, score: r2(b.score), k: b.k, P: b.P }; });
  }
  // Best setting per virus (sensitivity: does one setting suit all?).
  const byVirus = Object.fromEntries(Object.values(VIRUS).map((v) => {
    const idx = tuneI.filter((i) => VIRUS[D.sites[i].organism] === v);
    const sc = (j, p) => { let c = 0, n = 0; for (const i of idx) for (const set of SETS) { const a = S1[i][set]?.[j][p]; if (a) { c += a[0]; n += a[1]; } } return c / n; };
    return [v, Object.fromEntries(Object.keys(METHODS).map((m) => {
      let b = { score: Infinity };
      CONFIGS.forEach((c, j) => { if (c.m === m) FOLDS.forEach((P, p) => { const s = sc(j, p); if (s < b.score) b = { v: c.v, k: c.k, P, score: s }; }); });
      const g = CONFIGS.findIndex((c) => key(c) === key(picks[m]));
      return [m, { ...b, score: r2(b.score), global: r2(sc(g, FOLDS.indexOf(picks[m].P))) }];
    }))];
  }));

  // The best LOESS setting within each simulation set alone, and the effect of kappa at the chosen setting (tuning half).
  const bestL = Object.keys(METHODS).filter((m) => METHODS[m].loess).reduce((a, b) => (picks[b].score < picks[a].score ? b : a));
  const setScore = (j, p, set) => { let c = 0, n = 0; for (const i of tuneI) { const a = S1[i][set]?.[j][p]; if (a) { c += a[0]; n += a[1]; } } return c / n; };
  const bySet = Object.fromEntries(SETS.map((set) => [set, Object.fromEntries([bestL, 'span'].map((m) => {
    let b = { score: Infinity };
    CONFIGS.forEach((c, j) => { if (c.m === m) FOLDS.forEach((P, p) => { const s = setScore(j, p, set); if (s < b.score) b = { v: c.v, k: c.k, P, score: r2(s) }; }); });
    return [m, b];
  }))]));
  const kappa = all.filter((c) => c.m === bestL && c.v === picks[bestL].v).map((c) => ({ k: c.k, score: r2(c.score) }));

  // Configurations carried forward: each method's best, and the dashboard's defaults (with their own best P).
  const chosen = Object.values(picks).map((c) => ({ ...c, id: c.m }));
  for (const v of [0.1, 0.15, 0.2, 0.3]) chosen.push({ ...all.find((c) => c.m === 'span' && c.v === v), id: `span${v}` });
  const bestLoess = Object.keys(METHODS).filter((m) => METHODS[m].loess).reduce((a, b) => (picks[b].score < picks[a].score ? b : a));
  // Every window of the best LOESS and every span of the dashboard's, for the table of metrics by setting.
  const main = chosen.length;
  for (const v of METHODS[bestLoess].grid) chosen.push({ ...picks[bestLoess], v, id: `w${v}` });
  for (const v of METHODS.span.grid) chosen.push({ ...all.find((c) => c.m === 'span' && c.v === v), id: `s${v}` });
  // How firmly is the setting chosen? Setting picked in each of 1,000 bootstrap samples of the tuning sites.
  const tuneSites = Object.values(Object.groupBy(tuneI, (i) => D.sites[i].id)), rs = rng(SEED + 3);
  const stability = Object.fromEntries([bestLoess, 'span'].map((m) => {
    const js = METHODS[m].grid.map((v) => CONFIGS.findIndex((c) => c.m === m && c.v === v && c.k === picks[m].k)), p = FOLDS.indexOf(picks[m].P);
    const cell = tuneSites.map((idx) => js.map((j) => SETS.map((set) => { let a = 0, n = 0; for (const i of idx) { const q = S1[i][set]?.[j][p]; if (q) { a += q[0]; n += q[1]; } } return [a, n]; })));
    const hits = js.map(() => 0);
    for (let b = 0; b < 1000; b++) {
      const k = tuneSites.map(() => Math.floor(rs() * tuneSites.length));
      const sc = js.map((_, g) => mean(SETS.map((_, q) => { let a = 0, n = 0; for (const h of k) { a += cell[h][g][q][0]; n += cell[h][g][q][1]; } return a / n; })));
      hits[sc.indexOf(Math.min(...sc))]++;
    }
    return [m, METHODS[m].grid.map((v, g) => ({ v, share: r2(hits[g] / 1000) }))];
  }));
  console.log(chosen.slice(0, main).map((c) => `${c.id}: ${c.v} k${c.k} P${c.P} ${c.score.toFixed(2)}`).join('\n'));

  const S2 = await pool(2, D.sites.length, chosen);
  const testI = D.sites.map((s, i) => i).filter((i) => !D.tune.has(D.sites[i].id));
  const rowsOf = (i) => S2[i].sim;
  const score = (idx, id) => mean(SETS.map((set) => { let c = 0, n = 0; for (const i of idx) for (const o of rowsOf(i)) if (o.set === set) { c += o.full[id].cost; n += o.full[id].n; } return c / n; }));
  // Bootstrap over sites of the score ratio to a reference.
  const bySite = Object.values(Object.groupBy(testI, (i) => D.sites[i].id));
  const cells = bySite.map((idx) => Object.fromEntries(chosen.map((c) => [c.id, SETS.map((set) => { let a = 0, n = 0; for (const i of idx) for (const o of rowsOf(i)) if (o.set === set) { a += o.full[c.id].cost; n += o.full[c.id].n; } return [a, n]; })])));
  const rb = rng(SEED + 7), samples = Array.from({ length: BOOT }, () => bySite.map(() => Math.floor(rb() * bySite.length)));
  const bootScore = Object.fromEntries(chosen.map((c) => [c.id, samples.map((k) => mean(SETS.map((_, q) => { let a = 0, n = 0; for (const j of k) { a += cells[j][c.id][q][0]; n += cells[j][c.id][q][1]; } return a / n; })))]));
  const ratio = (id, ref) => ({ est: r2(score(testI, id) / score(testI, ref)), ci: ci(bootScore[id].map((v, b) => v / bootScore[ref][b])) });

  const obsSeries = D.snap.series.filter((s) => (VIRUS[s.organism] || (s.organism === PM && s.kind === 'site')) && s.x.length >= 60 && s.x.at(-1) - s.x[0] >= 365);
  const O = await pool(3, obsSeries.length, chosen);
  const cp = clinicalPairs(obsSeries, D.peaks.filter((p) => p.geo !== 'Canada'));

  // Bias against noise and sampling interval in the simulation, and the frequency experiment.
  const rt = rng(SEED + 9);
  const typeI = (a, b) => { // Welch t, 40 against 40 sites, no true difference
    let rej = 0;
    for (let k = 0; k < 4000; k++) {
      const g = [a, b].map((v) => Array.from({ length: 40 }, () => v[Math.floor(rt() * v.length)]));
      if (Math.abs(mean(g[0]) - mean(g[1])) / Math.sqrt((sd(g[0]) ** 2 + sd(g[1]) ** 2) / 40) > 1.99) rej++;
    }
    return r2(rej / 4000);
  };
  const methods = chosen.map((c) => {
    const id = c.id, sim = testI.flatMap(rowsOf), full = sim.map((o) => o.full[id]);
    const pull = (k) => sim.filter((o) => o[k]).map((o) => o[k][id]);
    const f = features(full), peaksOf = (rows, k = 0) => rows.flatMap((o) => o.d.map((d) => d[k]));
    const site = O.filter((o) => o.kind === 'site' && o.virus !== 'PMMoV'), comb = O.filter((o) => o.kind === 'combined'), pmm = O.filter((o) => o.virus === 'PMMoV');
    const clin = (kind, virus) => {
      const P = cp.filter((p) => p.kind === kind && (!virus || p.virus === virus));
      const off = P.map((p) => { const w = O[p.si].waves[id].map((v) => v[0] - p.clinical).filter((d) => Math.abs(d) <= 42).sort((a, b) => Math.abs(a) - Math.abs(b))[0]; return w ?? null; });
      const got = off.filter((v) => v != null);
      return { pairs: P.length, missed: r2(1 - got.length / P.length), median: median(got), mad: r2(mad(got)), sd: r2(sd(got)) };
    };
    // Same data, last 365 days only: shift of the estimates, and the type I error it causes between long and short records.
    const FY = pull('fullY'), Y = pull('year');
    const alt = (q) => { const s = (j) => mean(SETS.map((set) => { let a = 0, n = 0; for (const o of sim) if (o.set === set) { a += o.full[j].alt[q][0]; n += o.full[j].alt[q][1]; } return a / n; })); return { score: r2(s(id)), vsDefault: r2(s(id) / s('span0.2')), vsBestLoess: r2(s(id) / s(bestLoess)) }; };
    const t = total(full), W = pull('weekly'), FW = pull('fullW');
    const err = { peak: f.peak.sd, on25: f.on25.sd, on50: f.on50.sd, mid: f.mid.sd };
    return {
      id, m: c.m, label: METHODS[c.m].label, unit: METHODS[c.m].unit, setting: c.v, kappa: c.k, P: c.P, tuneScore: r2(c.score),
      score: r2(score(testI, id)), scoreCi: ci(bootScore[id]), vsBestLoess: ratio(id, bestLoess), vsDefault: ratio(id, 'span0.2'),
      sets: Object.fromEntries(SETS.map((set) => { const q = total(sim.filter((o) => o.set === set).map((o) => o.full[id])); return [set, { score: r2(q.score), sens: r2(q.sens), ppv: r2(q.ppv), n: q.n }]; })),
      viruses: Object.fromEntries(Object.values(VIRUS).map((v) => { const q = total(testI.filter((i) => VIRUS[D.sites[i].organism] === v).flatMap(rowsOf).map((o) => o.full[id])); return [v, { score: r2(q.score), sens: r2(q.sens), ppv: r2(q.ppv), n: q.n }]; })),
      sens: r2(t.sens), ppv: r2(t.ppv), waves: t.n, features: f,
      frequency: { full: { ...round(total(FW)), ...features(FW) }, weekly: { ...round(total(W)), ...features(W) }, shift: r2(mean(peaksOf(W)) - mean(peaksOf(FW))), shiftOnset: r2(mean(peaksOf(W, 2)) - mean(peaksOf(FW, 2))), typeI: typeI(peaksOf(FW), peaksOf(W)), typeIOnset: typeI(peaksOf(FW, 2), peaksOf(W, 2)) },
      recordLength: { full: round(total(FY)), year: { ...round(total(Y)), ...features(Y) }, shift: r2(mean(peaksOf(Y)) - mean(peaksOf(FY))), shiftOnset: r2(mean(peaksOf(Y, 2)) - mean(peaksOf(FY, 2))), typeI: typeI(peaksOf(FY), peaksOf(Y)), typeIOnset: typeI(peaksOf(FY, 2), peaksOf(Y, 2)), shiftDur: r2(mean(peaksOf(Y, 4)) - mean(peaksOf(FY, 4))), typeIDur: typeI(peaksOf(FY, 4), peaksOf(Y, 4)) },
      altCuts: Object.fromEntries(ALT_CUTS.map((cut, q) => [cut, alt(q)])), season: reliability(site, id), length: lengthEffect(site, id),
      reliability: Object.fromEntries([7, 14].map((s) => [s, Object.fromEntries(Object.entries(err).map(([k, e]) => { const lam = s * s / (s * s + e * e); return [k, { lam: r2(lam), sites: sitesNeeded(lam) }]; }))])),
      half: agree(site.map((o) => o.half[id])), halfCombined: agree(comb.map((o) => o.half[id])),
      thin: agree(site.filter((o) => o.thin).map((o) => o.thin[id])), year: agree(site.filter((o) => o.year).map((o) => o.year[id])),
      pmmov: r2(sum(pmm.map((o) => o.waves[id].length)) / sum(pmm.map((o) => o.years))),
      clinical: { site: clin('site'), combined: clin('combined'), byVirus: Object.fromEntries(Object.values(VIRUS).map((v) => [v, clin('site', v)])) },
      wavesPerYear: r2(sum(site.map((o) => o.waves[id].length)) / sum(site.map((o) => o.years))),
    };
  });
  // Decision rule of PLAN.md, for each method against the best LOESS and for the best LOESS against the default span.
  const rule = (m, ref, k) => ({ id: m.id, ref: ref.id, ratio: m[k], half: r2(m.half.score / ref.half.score), clinical: r2(m.clinical.site.mad / ref.clinical.site.mad),
    met: m[k].est <= 0.9 && m[k].ci[1] < 1 && m.half.score <= 1.1 * ref.half.score && m.clinical.site.mad <= 1.1 * ref.clinical.site.mad });
  const get = (id) => methods.find((m) => m.id === id);
  const decision = { alternatives: Object.keys(METHODS).filter((m) => !METHODS[m].loess).map((m) => rule(get(m), get(bestLoess), 'vsBestLoess')), default: rule(get(bestLoess), get('span0.2'), 'vsDefault') };
  const cis = testI.flatMap(rowsOf).flatMap((o) => o.ci || []);
  const res = {
    title: ENTRY.title, ranAt: new Date().toISOString(), dataAsOf: D.snap.generatedAt, snapshot: D.file,
    settings: { cut: CUT, folds: FOLDS, kappas: KAPPAS, tuneReps: TUNE_REPS, testReps: TEST_REPS, sets: SETS },
    counts: {
      series: D.sites.length, sites: new Set(D.sites.map((s) => s.id)).size, tuneSites: D.tune.size, testSites: bySite.length, testSeries: testI.length,
      simulations: testI.flatMap(rowsOf).length, dense: testI.flatMap(rowsOf).filter((o) => o.weekly).length,
      observedSites: O.filter((o) => o.kind === 'site' && o.virus !== 'PMMoV').length, observedCombined: O.filter((o) => o.kind === 'combined').length,
      virusSites: Object.fromEntries(Object.values(VIRUS).map((v) => [v, new Set(D.sites.filter((s) => VIRUS[s.organism] === v).map((s) => s.id)).size])),
      thinSeries: O.filter((o) => o.kind === 'site' && o.virus !== 'PMMoV' && o.thin).length, yearSeries: O.filter((o) => o.kind === 'site' && o.virus !== 'PMMoV' && o.year).length,
      pmmov: O.filter((o) => o.virus === 'PMMoV').length, clinicalPairs: cp.length, noiseMedian: r2(median(D.sites.map((s) => siteNoise(s).sigma))),
    },
    bestLoess, curves, byVirus, bySet, kappa, decision, stability, methods: methods.slice(0, main), panel: methods.slice(main),
    intervals: { n: cis.length, coverage: r2(cis.filter((c) => c.in).length / cis.length), width: r2(median(cis.map((c) => c.width))) },
  };
  const out = join(PUB, ENTRY.id);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'results.json'), JSON.stringify(res));
  const listPath = join(PUB, 'index.json'), list = JSON.parse(readFileSync(listPath, 'utf8')).filter((a) => a.id !== ENTRY.id);
  list.unshift({ ...ENTRY, dataAsOf: res.dataAsOf, ranAt: res.ranAt }); // first: the page opens on it
  writeFileSync(listPath, `${JSON.stringify(list, null, 2)}\n`);
  print(res);
}
const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r2(v)]));

function print(R) {
  const rl = (m) => ({ yShift: m.recordLength.shift, yOn: m.recordLength.shiftOnset, yDur: m.recordLength.shiftDur, tI: m.recordLength.typeI, tIon: m.recordLength.typeIOnset, tIdur: m.recordLength.typeIDur, c28: m.altCuts[28].vsBestLoess, c84: m.altCuts[84].vsBestLoess, d28: m.altCuts[28].vsDefault, d84: m.altCuts[84].vsDefault, ...Object.fromEntries(TIMES.map((f) => [`r_${f}`, `${m.season.season[f].rel} [${m.season.season[f].ci}] sd${m.season.season[f].sd}`])), n: m.season.season.peak.n, rp_peak: m.season.province.peak.rel, sdp: m.season.province.peak.sd });
  console.table(Object.fromEntries(R.methods.map((m) => [m.id, rl(m)])));
  console.table(Object.fromEntries(R.panel.map((m) => [m.id, { score: m.score, sens: m.sens, ppv: m.ppv, peakB: m.features.peak.bias, peakSd: m.features.peak.sd, onB: m.features.on50.bias, onSd: m.features.on50.sd, durB: m.features.dur.bias, hB: m.features.height.bias, half: m.half.score, thin: m.thin.score, year: m.year.score, pmmov: m.pmmov, clMiss: m.clinical.site.missed, clMad: m.clinical.site.mad, clSd: m.clinical.site.sd, rel: m.season.season.peak.rel, relOn: m.season.season.on50.rel, tI: m.frequency.typeI, tIon: m.frequency.typeIOnset }])));
  console.log(JSON.stringify({ stability: R.stability, bySet: R.bySet, kappa: R.kappa, decision: R.decision }));
  console.log(R.methods.map((m) => `${m.id}: length effect ${JSON.stringify(m.length)}`).join('\n'));
  console.log(R.counts, 'best LOESS:', R.bestLoess, 'intervals', R.intervals);
  console.table(Object.fromEntries(R.methods.map((m) => [m.id, { set: m.setting, k: m.kappa, P: m.P, score: m.score, vsL: `${m.vsBestLoess.est} [${m.vsBestLoess.ci}]`, vsDef: `${m.vsDefault.est} [${m.vsDefault.ci}]`, sens: m.sens, ppv: m.ppv, S1: m.sets.S1.score, S2: m.sets.S2.score, S3: m.sets.S3.score }])));
  console.table(Object.fromEntries(R.methods.map((m) => [m.id, Object.fromEntries(FEATURES.map((f) => [f, `${m.features[f].bias} ± ${m.features[f].sd}`]))])));
  console.table(Object.fromEntries(R.methods.map((m) => [m.id, { fScore: m.frequency.full.score, wScore: m.frequency.weekly.score, shift: m.frequency.shift, shOn: m.frequency.shiftOnset, tI: m.frequency.typeI, tIon: m.frequency.typeIOnset, yrF: m.recordLength.full.score, yr: m.recordLength.year.score, half: `${m.half.score} sd${m.half.sd}`, thin: m.thin.score, year: m.year.score, halfC: m.halfCombined.score, pmmov: m.pmmov, wpy: m.wavesPerYear, clMiss: m.clinical.site.missed, clMad: m.clinical.site.mad, clSd: m.clinical.site.sd, cMiss: m.clinical.combined.missed, cMad: m.clinical.combined.mad }])));
}

if (isMainThread && import.meta.filename === process.argv[1]) await main();
