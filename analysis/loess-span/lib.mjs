// Smoothers and scoring for the LOESS span analysis. Pure functions, no I/O.
// x: day numbers sorted ascending (no duplicates), y: per-date means, as the dashboard plots them.

// ─── Local polynomial fit (the dashboard's LOESS, plus variants) ─────────────

// Tricube weight for distance d at bandwidth lambda.
const tricube = (d, lambda) => {
  const u = d / lambda;
  if (u >= 1) return 0;
  const v = 1 - u * u * u;
  return v * v * v;
};

// Weighted local polynomial (degree 1 or 2) centred at x0 over points lo..hi of x, bandwidth lambda.
// rw: optional robustness weights. Returns { fit, lev }: lev is the hat-matrix weight on a point at x0
// itself (null when x0 is not a data point), used for GCV / AICc.
function localFit(x, y, x0, lo, hi, lambda, degree, rw) {
  let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0, self = 0, used = 0;
  for (let j = lo; j <= hi; j++) {
    const t = x[j] - x0;
    let w = tricube(Math.abs(t), lambda);
    if (rw) w *= rw[j];
    if (w === 0) continue;
    if (t === 0) self = rw ? rw[j] : 1;
    used++;
    const wt = w * t, wt2 = wt * t;
    s0 += w; s1 += wt; s2 += wt2; t0 += w * y[j]; t1 += wt * y[j];
    if (degree === 2) { s3 += wt2 * t; s4 += wt2 * t * t; t2 += wt2 * y[j]; }
  }
  if (s0 === 0) return { fit: NaN, lev: null };
  // Fewer weighted points than coefficients: no unique polynomial, so the weighted mean (the dashboard's own
  // fallback for a singular fit; the dashboard itself only reaches it by rounding luck, see README).
  if (used <= degree) return { fit: t0 / s0, lev: self ? self / s0 : null };
  if (degree === 1) {
    const det = s0 * s2 - s1 * s1;
    if (Math.abs(det) <= 1e-12 * s0 * s2 || det === 0) return { fit: t0 / s0, lev: self ? self / s0 : null };
    return { fit: (s2 * t0 - s1 * t1) / det, lev: self ? (self * s2) / det : null };
  }
  // Degree 2: first row of the inverse of [[s0 s1 s2] [s1 s2 s3] [s2 s3 s4]].
  const c00 = s2 * s4 - s3 * s3, c01 = -(s1 * s4 - s2 * s3), c02 = s1 * s3 - s2 * s2;
  const det = s0 * c00 + s1 * c01 + s2 * c02;
  if (!(Math.abs(det) > 1e-12 * Math.abs(s0 * c00)) ) return { fit: t0 / s0, lev: self ? self / s0 : null };
  return { fit: (c00 * t0 + c01 * t1 + c02 * t2) / det, lev: self ? (self * c00) / det : null };
}

// First index i with x[i] >= v.
function lowerBound(x, v) {
  let lo = 0, hi = x.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (x[m] < v) lo = m + 1; else hi = m;
  }
  return lo;
}

// The q nearest points to x0 (ties to the lower index, as the dashboard): [lo, hi, lambda].
function nearest(x, x0, q) {
  const n = x.length;
  let j = lowerBound(x, x0), i = j - 1, count = 0;
  while (count < q) {
    if (i < 0) j++;
    else if (j >= n) i--;
    else if (x0 - x[i] <= x[j] - x0) i--;
    else j++;
    count++;
  }
  const lo = i + 1, hi = j - 1;
  return [lo, hi, Math.max(x0 - x[lo], x[hi] - x0)];
}

// LOESS fitted on (x, y), evaluated at each of xs. Options:
//   span: fraction of points in each local fit (the dashboard's parameter), or
//   window: total width in days of each local fit (a fixed time window), widened where it holds too few points;
//   degree: 1 or 2 (dashboard: 2); rw: robustness weights; clamp: fitted values below 0 set to 0 (dashboard: yes).
// Returns { fit, lev } (lev only meaningful when xs === x).
export function loessPredict(x, y, xs, { span, window, degree = 2, rw = null, clamp = true } = {}) {
  const n = x.length, minPts = degree + 1;
  const fit = new Float64Array(xs.length), lev = new Float64Array(xs.length);
  for (let k = 0; k < xs.length; k++) {
    const x0 = xs[k];
    let lo, hi, lambda;
    if (n < minPts) { fit[k] = NaN; continue; }
    if (span != null) {
      const q = Math.max(minPts, Math.min(n, Math.round(span * n)));
      [lo, hi, lambda] = nearest(x, x0, q);
    } else {
      // Fixed window, but never fewer than degree + 2 points with weight above 0.
      const [l2, h2, lam2] = nearest(x, x0, Math.min(n, minPts + 1));
      lambda = Math.max(window / 2, lam2 * (1 + 1e-9));
      lo = Math.min(l2, lowerBound(x, x0 - lambda));
      hi = Math.max(h2, lowerBound(x, x0 + lambda) - 1);
    }
    if (lambda === 0) { fit[k] = y[lo]; lev[k] = 1; continue; }
    let r = localFit(x, y, x0, lo, hi, lambda, degree, rw);
    // Every weight 0: robustness weights all 0 nearby (retry without them), or, at a date that is not a data
    // point, the nearest points all exactly lambda away (plain mean of them). The dashboard fits only at data
    // points, where the point itself has weight 1, so it never gets here.
    if (Number.isNaN(r.fit) && rw) r = localFit(x, y, x0, lo, hi, lambda, degree, null);
    if (Number.isNaN(r.fit)) {
      let s = 0;
      for (let j = lo; j <= hi; j++) s += y[j];
      r = { fit: s / (hi - lo + 1), lev: null };
    }
    fit[k] = r.fit;
    lev[k] = r.lev ?? 0;
  }
  if (clamp) for (let k = 0; k < fit.length; k++) if (fit[k] < 0) fit[k] = 0;
  return { fit, lev };
}

// Robust LOESS (R loess family = "symmetric", iterations = 4): refits with bisquare weights on residuals.
export function robustLoessPredict(x, y, xs, opts) {
  let rw = null;
  for (let it = 0; it < 3; it++) {
    const { fit } = loessPredict(x, y, x, { ...opts, rw, clamp: false });
    const res = y.map((v, i) => Math.abs(v - fit[i]));
    const s = median(res);
    // Residuals all (nearly) 0: the fit passes through the points (tiny spans), so there is nothing to down-weight.
    if (!(s > 1e-9 * median(y.map(Math.abs)))) break;
    rw = res.map((r) => { const u = r / (6 * s); return u >= 1 ? 0 : (1 - u * u) ** 2; });
  }
  return loessPredict(x, y, xs, { ...opts, rw });
}

// LOESS on log(y + c), back-transformed. c: half the smallest value above 0.
export function logLoessPredict(x, y, xs, opts) {
  const c = logOffset(y);
  const { fit } = loessPredict(x, y.map((v) => Math.log(v + c)), xs, { ...opts, clamp: false });
  return { fit: fit.map((f) => Math.max(0, Math.exp(f) - c)) };
}

// ─── Benchmarks ─────────────────────────────────────────────────────────────

// Penalized smoother (Whittaker / discrete smoothing spline): minimises sum w (y - z)^2 + lambda * sum (second
// divided differences of z)^2 over the union of training and target dates, so target dates are filled by the
// penalty. lambda is per day^4, searched on a log grid. Banded Cholesky, O(n).
export function whittakerPredict(x, y, xs, { lambda }) {
  const all = [...new Set([...x, ...xs])].sort((a, b) => a - b);
  const m = all.length;
  const pos = new Map(all.map((v, i) => [v, i]));
  const w = new Float64Array(m), b = new Float64Array(m);
  x.forEach((v, i) => { const k = pos.get(v); w[k] = 1; b[k] = y[i]; });
  // A = W + lambda D'D, pentadiagonal: store diagonals a0 (i,i), a1 (i,i+1), a2 (i,i+2).
  const a0 = Float64Array.from(w), a1 = new Float64Array(m), a2 = new Float64Array(m);
  for (let i = 0; i + 2 < m; i++) {
    const h1 = all[i + 1] - all[i], h2 = all[i + 2] - all[i + 1], h = h1 + h2;
    const d = [2 / (h1 * h), -2 / (h1 * h2), 2 / (h2 * h)];
    // Scale so lambda means roughly the same at any spacing: rows weighted by their span in days.
    const s = Math.sqrt(h / 2);
    for (let p = 0; p < 3; p++) d[p] *= s;
    for (let p = 0; p < 3; p++) {
      a0[i + p] += lambda * d[p] * d[p];
      if (p < 2) a1[i + p] += lambda * d[p] * d[p + 1];
    }
    a2[i] += lambda * d[0] * d[2];
  }
  // Banded Cholesky L (bandwidth 2): l0 diag, l1 sub-1, l2 sub-2.
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / l0[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    const d = a0[i] - l1[i] * l1[i] - l2[i] * l2[i];
    l0[i] = Math.sqrt(Math.max(d, 1e-300));
  }
  const z = new Float64Array(m);
  for (let i = 0; i < m; i++) z[i] = (b[i] - (i >= 1 ? l1[i] * z[i - 1] : 0) - (i >= 2 ? l2[i] * z[i - 2] : 0)) / l0[i];
  for (let i = m - 1; i >= 0; i--) z[i] = (z[i] - (i + 1 < m ? l1[i + 1] * z[i + 1] : 0) - (i + 2 < m ? l2[i + 2] * z[i + 2] : 0)) / l0[i];
  return { fit: Float64Array.from(xs, (v) => Math.max(0, z[pos.get(v)])) };
}

// Centred rolling mean over a window of `window` days; a target with no data in its window takes the nearest value.
export function rollingPredict(x, y, xs, { window }) {
  return {
    fit: Float64Array.from(xs, (x0) => {
      const lo = lowerBound(x, x0 - window / 2), hi = lowerBound(x, x0 + window / 2 + 1e-9);
      if (hi > lo) { let s = 0; for (let j = lo; j < hi; j++) s += y[j]; return s / (hi - lo); }
      const j = lowerBound(x, x0);
      if (j <= 0) return y[0];
      if (j >= x.length) return y[x.length - 1];
      return x0 - x[j - 1] <= x[j] - x0 ? y[j - 1] : y[j];
    }),
  };
}

// ─── Scoring ────────────────────────────────────────────────────────────────

export const median = (a) => {
  const s = [...a].filter(Number.isFinite).sort((p, q) => p - q);
  if (!s.length) return NaN;
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
export const quantile = (a, p) => {
  const s = [...a].filter(Number.isFinite).sort((u, v) => u - v);
  if (!s.length) return NaN;
  const i = (s.length - 1) * p, lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};
export const logOffset = (y) => {
  const pos = y.filter((v) => v > 0);
  return pos.length ? Math.min(...pos) / 2 : 1;
};

// Blocked K-fold cross-validation folds: dates cut into `block`-day blocks, block b goes to fold b mod K.
export function blockFolds(x, { block = 14, k = 10 } = {}) {
  return x.map((v) => Math.floor((v - x[0]) / block) % k);
}

// Held-out error of one smoother setting. predict(xTrain, yTrain, xTest) -> fitted values at xTest.
// Returns { mse, se, msle } : mse = squared error on the data's scale, se = its standard error across folds
// (for the one-standard-error rule), msle = squared error of log10(value + c) (c = logOffset of the series).
export function cvScore(x, y, folds, predict, k = 10) {
  const c = logOffset(y);
  const foldMse = [];
  let sse = 0, ssl = 0, cnt = 0;
  for (let f = 0; f < k; f++) {
    const tr = [], te = [];
    folds.forEach((g, i) => (g === f ? te : tr).push(i));
    if (!te.length || tr.length < 4) continue;
    const fit = predict(tr.map((i) => x[i]), tr.map((i) => y[i]), te.map((i) => x[i]));
    let s = 0;
    te.forEach((i, j) => {
      const e = fit[j] - y[i];
      s += e * e;
      const el = Math.log10(Math.max(fit[j], 0) + c) - Math.log10(y[i] + c);
      ssl += el * el;
    });
    sse += s; cnt += te.length;
    foldMse.push(s / te.length);
  }
  const mse = sse / cnt;
  const mean = foldMse.reduce((a, b) => a + b, 0) / foldMse.length;
  const sd = Math.sqrt(foldMse.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, foldMse.length - 1));
  return { mse, se: sd / Math.sqrt(foldMse.length), msle: ssl / cnt };
}

// GCV and AICc (Hurvich, Simonoff & Tsai 1998) of a LOESS fit on the whole series.
export function infoCriteria(x, y, opts) {
  const { fit, lev } = loessPredict(x, y, x, opts);
  const n = x.length;
  let rss = 0, tr = 0;
  for (let i = 0; i < n; i++) { rss += (y[i] - fit[i]) ** 2; tr += lev[i]; }
  const s2 = rss / n;
  return {
    gcv: (n * rss) / (n - tr) ** 2,
    aicc: n - tr - 2 > 0 ? Math.log(s2) + 1 + (2 * (tr + 1)) / (n - tr - 2) : Infinity,
    df: tr,
  };
}

// The best setting and every setting within one standard error of it (the zone of indifference).
// scores: [{ value, mse, se }] -> { best, zone: [lowest value, highest value], inZone: Set }
export function oneSe(scores) {
  let b = scores[0];
  for (const s of scores) if (s.mse < b.mse) b = s;
  const inZone = scores.filter((s) => s.mse <= b.mse + b.se).map((s) => s.value);
  return { best: b.value, zone: [Math.min(...inZone), Math.max(...inZone)], inZone: new Set(inZone) };
}

// Small seeded random number generator (mulberry32), so simulations repeat exactly.
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const gauss = (r) => Math.sqrt(-2 * Math.log(r() || 1e-12)) * Math.cos(2 * Math.PI * r());
