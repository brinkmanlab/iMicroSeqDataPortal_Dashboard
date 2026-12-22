// Smoothers, wave detection and scoring for the wave characteristics analysis. Pure functions, no I/O.
// x: day numbers sorted ascending (no duplicates), y: per-date means. Fits are evaluated on a daily grid.
import { loessPredict, rollingPredict, median, quantile } from '../loess-span/lib.mjs';

export const daily = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const HUGE = 1e300;

// ─── Transform: log(y + c), c = kappa x the 95th percentile ─────────────────
export const offset = (y, kappa) => Math.max(kappa * quantile(y, 0.95), 1e-9 * Math.max(...y), 1e-12);
const back = (z, c) => Float64Array.from(z, (v) => Math.max(0, Math.exp(Math.min(v, 700)) - c));

// Noise SD of z from differences between samples up to 8 days apart, so no smoother is involved.
// use: which samples count (e.g. above the detection limit). null when under 10 pairs.
export function diffSd(x, z, use = () => true) {
  const d = [];
  for (let i = 1; i < x.length; i++) if (x[i] - x[i - 1] <= 8 && use(i) && use(i - 1)) d.push(Math.abs(z[i] - z[i - 1]));
  return d.length < 10 ? null : median(d) / 0.6745 / Math.SQRT2;
}

// ─── Whittaker smoother on a daily grid ──────────────────────────────────────
// Minimises sum w (z - f)^2 + lambda sum (second differences of f)^2. Also returns the banded Cholesky factor
// (for posterior draws) and the profile REML criterion (-2 log restricted likelihood, up to a constant).
export function whittaker(x, z, w, x0, m, lambda) {
  const a0 = new Float64Array(m), a1 = new Float64Array(m), a2 = new Float64Array(m), b = new Float64Array(m);
  let zwz = 0;
  for (let i = 0; i < x.length; i++) { const k = x[i] - x0; a0[k] += w[i]; b[k] += w[i] * z[i]; zwz += w[i] * z[i] * z[i]; }
  for (let i = 0; i + 2 < m; i++) {
    a0[i] += lambda; a0[i + 1] += 4 * lambda; a0[i + 2] += lambda;
    a1[i] -= 2 * lambda; a1[i + 1] -= 2 * lambda; a2[i] += lambda;
  }
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m), f = new Float64Array(m);
  let logdet = 0;
  for (let i = 0; i < m; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / l0[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    l0[i] = Math.sqrt(Math.max(a0[i] - l1[i] * l1[i] - l2[i] * l2[i], 1e-14 * a0[i]));
    logdet += 2 * Math.log(l0[i]);
  }
  for (let i = 0; i < m; i++) f[i] = (b[i] - (i >= 1 ? l1[i] * f[i - 1] : 0) - (i >= 2 ? l2[i] * f[i - 2] : 0)) / l0[i];
  let q = 0;
  for (let i = 0; i < m; i++) q += f[i] * f[i]; // b' A^-1 b
  solveUp(l0, l1, l2, f);
  const n = x.length, s2 = Math.max((zwz - q) / (n - 2), 1e-12);
  return { f, l0, l1, l2, s2, reml: logdet - (m - 2) * Math.log(lambda) + (n - 2) * Math.log(s2) };
}
function solveUp(l0, l1, l2, f) {
  const m = f.length;
  for (let i = m - 1; i >= 0; i--) f[i] = (f[i] - (i + 1 < m ? l1[i + 1] * f[i + 1] : 0) - (i + 2 < m ? l2[i + 2] * f[i + 2] : 0)) / l0[i];
}
// One draw from the posterior of the smooth curve.
export function draw(fit, gauss) {
  const e = Float64Array.from(fit.f, () => gauss() * Math.sqrt(fit.s2));
  solveUp(fit.l0, fit.l1, fit.l2, e);
  return e.map((v, i) => v + fit.f[i]);
}

const tWeights = (x, z, x0, f, s2) => z.map((v, i) => 5 / (4 + (v - f[x[i] - x0]) ** 2 / s2)); // Student t, 4 df
// lambda by REML on a log grid refined by golden section, lambda >= min; Student-t weights, 3 rounds.
export function remlFit(x, z, x0, m, min = 10) {
  let w = z.map(() => 1), best;
  for (let round = 0; round < 3; round++) {
    const at = (l) => whittaker(x, z, w, x0, m, 10 ** l).reml;
    let bl = 1, bv = HUGE;
    for (let l = 1; l <= 7.5; l += 0.5) { const v = at(l); if (v < bv) { bv = v; bl = l; } }
    let a = bl - 0.5, d = bl + 0.5;
    for (let k = 0; k < 8; k++) { const p = d - 0.618 * (d - a), q = a + 0.618 * (d - a); if (at(p) < at(q)) d = q; else a = p; }
    const lambda = Math.max(min, 10 ** ((a + d) / 2));
    best = { ...whittaker(x, z, w, x0, m, lambda), lambda };
    w = tWeights(x, z, x0, best.f, best.s2);
  }
  return best;
}
// Days each sample stands for (at most 10), so that a fixed penalty smooths daily and weekly series over the same time.
const gapWeights = (x) => x.map((t, i) => Math.min(10, ((x[i + 1] ?? t + (t - x[i - 1])) - (x[i - 1] ?? t - (x[i + 1] - t))) / 2));
function robustWhittaker(x, z, x0, m, lambda, w0 = z.map(() => 1)) {
  let w = w0, r;
  for (let k = 0; k < 3; k++) { r = whittaker(x, z, w, x0, m, lambda); w = tWeights(x, z, x0, r.f, r.s2 / median(w0)).map((v, i) => v * w0[i]); }
  return r;
}

// ─── Methods: fit(x, y, setting, kappa) -> values on the daily grid x[0]..x[n-1], original scale ──
const WIN = [21, 28, 35, 42, 56, 70, 84, 112, 140, 168, 196, 224, 280];
const grid = (x) => daily(x[0], x[x.length - 1]);
function onLog(x, y, kappa, f) {
  const c = offset(y, kappa);
  return back(f(y.map((v) => Math.log(v + c))), c);
}
function robLog(x, z, g, window) { // as R's family = "symmetric"
  let rw = null;
  for (let it = 0; it < 3; it++) {
    const f = loessPredict(x, z, x, { window, rw, clamp: false }).fit;
    const res = z.map((v, i) => Math.abs(v - f[i])), s = median(res);
    if (!(s > 1e-9)) break;
    rw = res.map((r) => { const u = r / (6 * s); return u >= 1 ? 0 : (1 - u * u) ** 2; });
  }
  return loessPredict(x, z, g, { window, rw, clamp: false }).fit;
}
export const METHODS = {
  span: { label: 'LOESS, span (dashboard)', unit: 'span', loess: true, grid: [0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5], fit: (x, y, v) => loessPredict(x, y, grid(x), { span: v }).fit },
  win: { label: 'LOESS, fixed window', unit: 'd', loess: true, grid: WIN, fit: (x, y, v) => loessPredict(x, y, grid(x), { window: v }).fit },
  logwin: { label: 'LOESS on log scale, fixed window', unit: 'd', loess: true, log: true, grid: WIN, fit: (x, y, v, k) => onLog(x, y, k, (z) => loessPredict(x, z, grid(x), { window: v, clamp: false }).fit) },
  logwin1: { label: 'LOESS degree 1 on log scale, fixed window', unit: 'd', loess: true, log: true, grid: WIN, fit: (x, y, v, k) => onLog(x, y, k, (z) => loessPredict(x, z, grid(x), { window: v, degree: 1, clamp: false }).fit) },
  roblog: { label: 'Robust LOESS on log scale, fixed window', unit: 'd', loess: true, log: true, grid: WIN, fit: (x, y, v, k) => onLog(x, y, k, (z) => robLog(x, z, grid(x), v)) },
  whit: { label: 'Penalized spline on log scale, fixed penalty', unit: 'log10 λ', log: true, grid: [2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5], fit: (x, y, v, k) => onLog(x, y, k, (z) => robustWhittaker(x, z, x[0], x[x.length - 1] - x[0] + 1, 10 ** v).f) },
  whitd: { label: 'Penalized spline on log scale, fixed penalty, density weights', unit: 'log10 λ', log: true, grid: [3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5, 7], fit: (x, y, v, k) => onLog(x, y, k, (z) => robustWhittaker(x, z, x[0], x[x.length - 1] - x[0] + 1, 10 ** v, gapWeights(x)).f) },
  reml: { label: 'Penalized spline on log scale, REML penalty per series', unit: 'min. log10 λ', log: true, grid: [1, 3, 3.5, 4, 4.5, 5], fit: (x, y, v, k) => onLog(x, y, k, (z) => remlFit(x, z, x[0], x[x.length - 1] - x[0] + 1, 10 ** v).f) },
  shared: { label: 'Penalized spline on log scale, common process variance', unit: 'log10 τ', log: true, grid: [-3.5, -3.25, -3, -2.75, -2.5, -2.25, -2, -1.75], fit: (x, y, v, k) => onLog(x, y, k, (z) => {
    const c = offset(y, k), s = diffSd(x, z, (i) => y[i] > c) ?? 0.5;
    return robustWhittaker(x, z, x[0], x[x.length - 1] - x[0] + 1, Math.max(0.15, s) ** 2 / 10 ** (2 * v)).f;
  }) },
  roll: { label: 'Centred rolling mean', unit: 'd', grid: [14, 21, 28, 42, 56, 70, 84, 112], fit: (x, y, v) => rollingPredict(x, y, grid(x), { window: v }).fit },
};

// ─── Waves ───────────────────────────────────────────────────────────────────
// Local maxima of f with prominence >= fold on both sides and height >= minHeight x the curve's maximum.
// f: daily values from day x0. Troughs reach no further than the neighbouring waves. A maximum on an end is no wave.
export function waves(f, x0, fold = 2, minHeight = 0.1) {
  const n = f.length;
  let top = 0;
  for (const v of f) if (v > top) top = v;
  if (!(top > 0)) return [];
  const eps = 0.01 * top; // keeps folds finite where the curve touches 0
  const pk = [];
  for (let i = 1; i < n - 1;) {
    let j = i;
    while (j + 1 < n && f[j + 1] === f[i]) j++;
    if (f[i] > f[i - 1] && j < n - 1 && f[i] > f[j + 1] && f[i] >= minHeight * top) {
      let lo = f[i], hi = f[i];
      for (let k = i - 1; k >= 0 && f[k] <= f[i]; k--) if (f[k] < lo) lo = f[k];
      for (let k = j + 1; k < n && f[k] <= f[i]; k++) if (f[k] < hi) hi = f[k];
      if ((f[i] + eps) >= fold * (Math.max(lo, hi) + eps)) pk.push((i + j) >> 1);
    }
    i = j + 1;
  }
  return pk.map((p, k) => {
    const a = k ? pk[k - 1] : 0, b = k + 1 < pk.length ? pk[k + 1] : n - 1;
    let l = p, r = p;
    for (let i = p; i >= a; i--) if (f[i] < f[l]) l = i;
    for (let i = p; i <= b; i++) if (f[i] < f[r]) r = i;
    const cross = (q, side) => {
      const t = side < 0 ? l : r, level = f[t] + q * (f[p] - f[t]);
      let i = p;
      while (i !== t && f[i] > level) i += side;
      const g = f[i - side] - f[i];
      return x0 + i - side * (g > 0 ? (level - f[i]) / g : 0);
    };
    const on50 = cross(0.5, -1), off50 = cross(0.5, 1);
    return { peak: x0 + p, height: f[p], on25: cross(0.25, -1), on50, off50, mid: (on50 + off50) / 2, dur: off50 - on50 };
  });
}

// One-to-one matching of two sorted lists of peak dates minimising sum |d| + (cut / 2) x unmatched (GOSPA, p = 1,
// alpha = 2), by dynamic programming (an optimal matching on a line never crosses). -> pairs of indexes.
export function match(a, b, cut = 42) {
  const n = a.length, m = b.length, h = cut / 2;
  const D = Array.from({ length: n + 1 }, (_, i) => Array.from({ length: m + 1 }, (_, j) => (i && j ? 0 : (i + j) * h)));
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) D[i][j] = Math.min(D[i - 1][j] + h, D[i][j - 1] + h, D[i - 1][j - 1] + Math.min(cut, Math.abs(a[i - 1] - b[j - 1])));
  const out = [];
  for (let i = n, j = m; i && j;) {
    const d = Math.abs(a[i - 1] - b[j - 1]);
    if (d < cut && D[i][j] === D[i - 1][j - 1] + d) { out.push([--i, --j]); } else if (D[i][j] === D[i - 1][j] + h) i--; else if (D[i][j] === D[i][j - 1] + h) j--; else { i--; j--; }
  }
  return out.reverse();
}

// Detected waves against true ones. ok(day): is a wave at this day covered by the data? Uncovered ones are left out.
export function compare(truth, found, ok = () => true, cut = 42) {
  const pairs = match(truth.map((w) => w.peak), found.map((w) => w.peak), cut);
  const mt = new Set(pairs.map((p) => p[0])), mf = new Set(pairs.map((p) => p[1]));
  const kept = pairs.filter(([i]) => ok(truth[i].peak)).map(([i, j]) => [truth[i], found[j]]);
  const miss = truth.filter((w, i) => !mt.has(i) && ok(w.peak)).length;
  const extra = found.filter((w, j) => !mf.has(j) && ok(w.peak)).length;
  return { pairs: kept, miss, extra, n: kept.length + miss, truth: truth.filter((w) => ok(w.peak)).length, cost: kept.reduce((s, [t, f]) => s + Math.abs(t.peak - f.peak), 0) + (cut / 2) * (miss + extra) };
}

// Coverage rule: >= 28 d from both ends, and no gap between samples over 21 d within +-28 d.
export function covered(x) {
  return (d) => {
    if (d - x[0] < 28 || x[x.length - 1] - d < 28) return false;
    let prev = x[0];
    for (const t of x) { if (t - prev > 21 && t > d - 28 && prev < d + 28) return false; prev = t; }
    return true;
  };
}
