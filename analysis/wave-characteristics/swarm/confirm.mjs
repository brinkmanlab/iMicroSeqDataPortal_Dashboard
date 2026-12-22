// Swarm, last step: candidates that beat the 196-day log LOESS on both tuning sets (cull.json), scored on new simulated
// series at the evaluation sites, which no candidate was tuned or culled on; and extra checks of the smoothers.
// Usage: node analysis/wave-characteristics/swarm/confirm.mjs   -> public/analysis/wave-characteristics/swarm.json
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { availableParallelism } from 'node:os';
import { Worker, isMainThread, parentPort } from 'node:worker_threads';
import { quantile, median, rng, gauss } from '../../loess-span/lib.mjs';
import { parseRvd, RVD_FILES, VIRUS } from '../../loess-span/peaks.mjs';
import { METHODS, waves, compare, covered, daily } from '../lib.mjs';
import { simulate, siteNoise, clinicalCurves, observe } from '../sim.mjs';

const HERE = import.meta.dirname, SPAN = join(HERE, '..', '..', 'loess-span'), PUB = join(HERE, '..', '..', '..', 'public', 'analysis', 'wave-characteristics');
const SEED = 20261222, NEW = 9e7, REPS = 10, SETS = ['S1', 'S2', 'S3'], PM = 'Pepper mild mottle virus';
const cull = JSON.parse(readFileSync(join(HERE, 'cull.json'), 'utf8'));
const REFS = { loess: ['logwin', 196, 0.003, 2], span02: ['span', 0.2, null, 3], reml: ['reml', 4, 0.1, 2] };

async function methods() {
  const M = Object.entries(REFS).map(([id, [m, v, k, P]]) => ({ id, find: (x, y) => waves(METHODS[m].fit(x, y, v, k), x[0], P) }));
  for (const f of readdirSync(join(HERE, 'survivors')).sort()) {
    const c = await import(`./survivors/${f}`), P = cull[f].data.P;
    M.push({ id: f.replace('.mjs', ''), find: c.detect ? (x, y) => c.detect(x, y).sort((a, b) => a.peak - b.peak) : (x, y) => waves(c.fit(x, y), x[0], P) });
  }
  return M;
}
function load() {
  const file = readdirSync(join(SPAN, 'snapshot')).filter((f) => f.endsWith('.json.gz')).sort().at(-1);
  const snap = JSON.parse(gunzipSync(readFileSync(join(SPAN, 'snapshot', file))));
  const curves = clinicalCurves(RVD_FILES.flatMap((f) => parseRvd(readFileSync(join(SPAN, 'reference', f), 'utf8'))));
  const pm = new Map(snap.series.filter((s) => s.kind === 'site' && s.organism === PM && s.x.at(-1) - s.x[0] >= 365).map((s) => [s.id, s]));
  const sites = snap.series.filter((s) => s.kind === 'site' && VIRUS[s.organism] && s.x.length >= 60 && s.x.at(-1) - s.x[0] >= 365);
  const r = rng(SEED), ids = [...new Set(sites.map((s) => s.id))].sort(); // the halves of run.mjs
  for (let i = ids.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [ids[i], ids[j]] = [ids[j], ids[i]]; }
  const tune = new Set(ids.slice(0, ids.length >> 1));
  return { curves, pm, test: sites.filter((s) => !tune.has(s.id)) };
}
const thin = (x, y) => { const k = []; let next = -Infinity; x.forEach((t, i) => { if (t >= next) { k.push(i); next = x[0] + 7 * (Math.floor((t - x[0]) / 7) + 1); } }); return [k.map((i) => x[i]), k.map((i) => y[i])]; };
const medGap = (x) => median(x.slice(1).map((d, i) => d - x[i]));
const brief = (R) => ({ c: R.cost, n: R.n, m: R.miss, e: R.extra, d: R.pairs.map(([t, w]) => [w.peak - t.peak, w.on50 - t.on50, w.off50 - w.on50 - t.dur]) });

// Waves that are Gaussian on the original scale: spacing as in S1, SD 12 to 35 d. scale: wave height over a fixed base.
function gaussian(virus, a, b, r, scale = 1, base = 0.05) {
  const sars = virus === 'SARS-CoV-2', u = (p, q) => p + (q - p) * r(), w = [];
  for (let c = a - u(0, sars ? 200 : 365); c < b + 100; c += sars ? u(90, 210) : u(335, 395)) w.push([c, Math.exp(0.6 * gauss(r)), u(12, 35)]);
  return (t) => base + scale * w.reduce((s, [c, h, g]) => s + h * Math.exp(-(((t - c) / g) ** 2) / 2), 0);
}
function work(D, M, i) {
  const s = D.test[i], x = s.x, virus = VIRUS[s.organism], noise = siteNoise(s), ctx = { curves: D.curves, pmmov: D.pm.get(s.id), noise };
  const out = { site: s.id, years: (x.at(-1) - x[0]) / 365.25, sim: [], none: {}, gauss: [], noise: [], size: [], end: [] };
  const truth = (f, a, b) => waves(daily(a, b).map(f), a, 2), seed = (k) => rng(SEED + NEW + 1000 * i + k);
  const all = (f) => Object.fromEntries(M.map((m) => [m.id, f(m)]));
  SETS.forEach((set, q) => {
    for (let rep = 0; rep < REPS; rep++) {
      const S = simulate(set, s, ctx, seed(100 * q + rep));
      if (!S) break;
      const T = truth(S.truth, S.x[0], S.x.at(-1)), ok = covered(S.x), [wx, wy] = thin(S.x, S.y), okW = covered(wx), dense = medGap(S.x) <= 3.5;
      const k0 = S.x.findIndex((t) => t > S.x.at(-1) - 365), yx = S.x.slice(k0), yy = S.y.slice(k0), okY = covered(yx), long = S.x.at(-1) - S.x[0] >= 730;
      out.sim.push({ set, m: all((m) => {
        const W = m.find(S.x, S.y), o = { full: brief(compare(T, W, ok)), pre: brief(compare(T.filter((w) => ok(w.peak)), W.filter((w) => ok(w.peak)))) };
        if (dense) { const b = (d) => ok(d) && okW(d); o.fw = brief(compare(T, W, b)); o.w = brief(compare(T, m.find(wx, wy), b)); }
        if (long) { const b = (d) => ok(d) && okY(d); o.fy = brief(compare(T, W, b)); o.y = brief(compare(T, m.find(yx, yy), b)); }
        return o;
      }) });
    }
  });
  const R = 3, ok = covered(x), A = x[0], B = x.at(-1);
  for (let rep = 0; rep < R; rep++) {
    const flat = observe(x, () => 1, noise, seed(400 + rep));
    for (const m of M) out.none[m.id] = (out.none[m.id] || 0) + m.find(x, flat).length / R;
    const g = gaussian(virus, A, B, seed(500 + rep)), T = truth(g, A, B), y = observe(x, g, noise, seed(510 + rep));
    out.gauss.push(all((m) => brief(compare(T, m.find(x, y), ok))));
    // Same waves and random numbers, noise SD 0.4 or 0.8; then the same waves 10 times higher over the same base.
    const N = (sigma) => observe(x, g, { sigma, share: 0 }, seed(520 + rep)), n1 = N(0.4), n2 = N(0.8);
    out.noise.push(all((m) => [n1, n2].map((v) => brief(compare(T, m.find(x, v), ok)))));
    const G = [0.3, 3].map((k) => gaussian(virus, A, B, seed(530 + rep), k)), Y = G.map((f) => observe(x, f, { sigma: noise.sigma, share: 0 }, seed(540 + rep)));
    out.size.push(all((m) => G.map((f, k) => brief(compare(truth(f, A, B), m.find(x, Y[k]), ok)))));
    // Waves peaking in the last 28 days, true peak taken from the curve continued for 120 days.
    const late = truth(g, A, B + 120).filter((w) => w.peak > B - 28 && w.peak <= B);
    out.end.push(all((m) => brief(compare(late, m.find(x, y).filter((w) => w.peak > B - 56)))));
  }
  return out;
}

async function main() {
  const D = load(), n = D.test.length, res = new Array(n), t0 = Date.now(), ids = (await methods()).map((m) => m.id);
  let next = 0;
  await Promise.all(Array.from({ length: Math.max(1, Math.min(availableParallelism() - 4, 18)) }, () => new Promise((ok, bad) => {
    const w = new Worker(import.meta.filename, { workerData: { indexes: [] } }); // indexes: see ../run.mjs
    w.on('message', ({ i, r }) => { if (i >= 0) res[i] = r; w.postMessage(next < n ? next++ : -1); });
    w.on('error', bad);
    w.on('exit', ok);
  })));
  const sum = (a) => a.reduce((p, q) => p + q, 0), mean = (a) => sum(a) / a.length, r2 = (v) => Math.round(v * 100) / 100;
  const sd = (a) => { const m = mean(a); return Math.sqrt(mean(a.map((v) => (v - m) ** 2))); };
  const sites = Object.values(Object.groupBy(res, (o) => o.site)), rb = rng(SEED + 17), boots = Array.from({ length: 2000 }, () => sites.map(() => Math.floor(rb() * sites.length)));
  const ci = (b) => [r2(quantile(b, 0.025)), r2(quantile(b, 0.975))], pool = (rows) => sum(rows.map((o) => o.c)) / sum(rows.map((o) => o.n));
  const cell = (id, k) => sites.map((v) => SETS.map((set) => { const a = v.flatMap((o) => o.sim).filter((o) => o.set === set).map((o) => o.m[id][k]); return [sum(a.map((o) => o.c)), sum(a.map((o) => o.n))]; }));
  const score = (c, k = c.map((_, j) => j)) => mean(SETS.map((_, q) => sum(k.map((j) => c[j][q][0])) / sum(k.map((j) => c[j][q][1]))));
  const gcell = (id) => sites.map((v) => { const a = v.flatMap((o) => o.gauss).map((o) => o[id]); return [sum(a.map((o) => o.c)), sum(a.map((o) => o.n))]; });
  const gs = (c, k = c.map((_, j) => j)) => sum(k.map((j) => c[j][0])) / sum(k.map((j) => c[j][1]));
  const L = cell('loess', 'full'), LB = boots.map((k) => score(L, k)), GL = gcell('loess'), GB = boots.map((k) => gs(GL, k));
  const col = (a, j) => mean(a.flatMap((o) => o.d.map((d) => d[j])).filter(Number.isFinite)), shift = (a, b, j) => r2(col(b, j) - col(a, j));
  const out = ids.map((id) => {
    const c = cell(id, 'full'), rows = res.flatMap((o) => o.sim).map((o) => o.m[id]), full = rows.map((o) => o.full), N = sum(full.map((o) => o.n)), miss = sum(full.map((o) => o.m)), extra = sum(full.map((o) => o.e));
    const g = gcell(id), has = (k) => rows.filter((o) => o[k]).map((o) => o[k]), pair = (k, j) => res.flatMap((o) => o[k]).map((o) => o[id][j]), end = res.flatMap((o) => o.end).map((o) => o[id]);
    const none = (v) => sum(v.map((o) => o.none[id])) / sum(v.map((o) => o.years));
    return {
      id, score: r2(score(c)), ratio: r2(score(c) / score(L)), ci: ci(boots.map((k, b) => score(c, k) / LB[b])), sens: r2(1 - miss / N), ppv: r2((N - miss) / (N - miss + extra)), peakSd: r2(sd(full.flatMap((o) => o.d.map((d) => d[0])))),
      matchAfter: r2(score(cell(id, 'pre'))), weekly: { peak: shift(has('fw'), has('w'), 0), onset: shift(has('fw'), has('w'), 1) }, year: { score: r2(pool(has('y'))), full: r2(pool(has('fy'))), duration: shift(has('fy'), has('y'), 2) },
      falsePerYear: r2(none(res)), falseCi: ci(boots.map((k) => none(k.flatMap((j) => sites[j])))),
      gaussian: { score: r2(gs(g)), ratio: r2(gs(g) / gs(GL)), ci: ci(boots.map((k, b) => gs(g, k) / GB[b])) },
      noiseSd: [0, 1, 2].map((j) => shift(pair('noise', 0), pair('noise', 1), j)), size: [0, 1, 2].map((j) => shift(pair('size', 0), pair('size', 1), j)), // peak, onset, duration
      end: { n: sum(end.map((o) => o.n)), found: r2(1 - sum(end.map((o) => o.m)) / sum(end.map((o) => o.n))) },
    };
  });
  const cut = Object.fromEntries(Object.entries(cull).filter(([f, v]) => v.data.score && !f.startsWith('base')).map(([f, v]) => [f.replace('.mjs', ''), [v.data.score, v.gate.score]]));
  const res2 = { ranAt: new Date().toISOString(), sites: sites.length, series: n, simulations: sum(res.map((o) => o.sim.length)), reference: [cull['base-loess.mjs'].data.score, cull['base-loess.mjs'].gate.score], candidates: cut, methods: out };
  writeFileSync(join(PUB, 'swarm.json'), JSON.stringify(res2));
  console.log(`${Math.round((Date.now() - t0) / 1000)} s, ${res2.simulations} simulations`);
  for (const o of [...out].sort((a, b) => a.score - b.score)) console.log(o.id.padEnd(13), JSON.stringify({ ...o, id: undefined }));
}

if (!isMainThread) {
  const D = load(), M = await methods();
  parentPort.on('message', (i) => { if (i < 0) process.exit(0); parentPort.postMessage({ i, r: work(D, M, i) }); });
  parentPort.postMessage({ i: -1 });
} else if (import.meta.filename === process.argv[1]) await main();
