// m04: L1 trend filtering (penalty on sum |second differences|) on log(y + c), piecewise linear.
// Solved by IRLS: each step is a penta-diagonal weighted least squares solved by banded Cholesky.
const LAMBDA = 1000;   // penalty per unit of |second difference|, data weights are days each sample stands for
const KAPPA = 0.05;  // c = KAPPA x 95th percentile of y
const SIGMA = 0.65;  // noise SD (log units) for Student-t outlier weights
const EPS = 0.01;    // floor on |second difference| in IRLS
const ITER = 30;     // IRLS steps per solve
const ROUNDS = 3;    // outer robust reweighting rounds

function quantile95(y) {
  const s = Float64Array.from(y).sort();
  const p = 0.95 * (s.length - 1), lo = Math.floor(p), hi = Math.min(s.length - 1, lo + 1);
  return s[lo] + (p - lo) * (s[hi] - s[lo]);
}

// Days each sample stands for (at most 10); mirrored at the ends.
function gapWeights(x) {
  const n = x.length;
  return x.map((t, i) => {
    const next = i + 1 < n ? x[i + 1] : t + (t - x[i - 1]);
    const prev = i > 0 ? x[i - 1] : t - (x[i + 1] - t);
    return Math.min(10, (next - prev) / 2);
  });
}

// Solve A f = b for symmetric penta-diagonal A: a0 = diagonal, a1[i] = A[i+1][i], a2[i] = A[i+2][i].
function bandedSolve(a0, a1, a2, b) {
  const m = b.length;
  const d = new Float64Array(m), p = new Float64Array(m), q = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    const pi1 = i >= 1 ? p[i - 1] : 0, qi2 = i >= 2 ? q[i - 2] : 0, qi1 = i >= 1 ? q[i - 1] : 0;
    d[i] = Math.sqrt(Math.max(a0[i] - pi1 * pi1 - qi2 * qi2, 1e-12));
    q[i] = a2[i] / d[i];
    p[i] = (a1[i] - qi1 * pi1) / d[i];
  }
  const z = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    z[i] = (b[i] - (i >= 1 ? p[i - 1] * z[i - 1] : 0) - (i >= 2 ? q[i - 2] * z[i - 2] : 0)) / d[i];
  }
  const f = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) {
    f[i] = (z[i] - (i + 1 < m ? p[i] * f[i + 1] : 0) - (i + 2 < m ? q[i] * f[i + 2] : 0)) / d[i];
  }
  return f;
}

// min sum_i w_i (z_i - f[idx_i])^2 + lambda sum_k |f[k] - 2 f[k+1] + f[k+2]| on a grid of m points.
function solveL1(idx, z, w, m, lambda) {
  const a0 = new Float64Array(m), b = new Float64Array(m);
  for (let i = 0; i < idx.length; i++) { a0[idx[i]] += w[i]; b[idx[i]] += w[i] * z[i]; }
  const u = new Float64Array(Math.max(m - 2, 0)).fill(1);
  let f = new Float64Array(m);
  for (let it = 0; it < ITER; it++) {
    const A0 = Float64Array.from(a0), A1 = new Float64Array(m), A2 = new Float64Array(m);
    for (let k = 0; k + 2 < m; k++) {
      const uk = lambda * u[k];
      A0[k] += uk; A0[k + 1] += 4 * uk; A0[k + 2] += uk;
      A1[k] += -2 * uk; A1[k + 1] += -2 * uk; A2[k] += uk;
    }
    for (let i = 0; i < m; i++) A0[i] += 1e-9;
    f = bandedSolve(A0, A1, A2, b);
    for (let k = 0; k + 2 < m; k++) {
      const g = f[k] - 2 * f[k + 1] + f[k + 2];
      u[k] = 1 / Math.max(Math.abs(g), EPS);
    }
  }
  return f;
}

export function fit(x, y) {
  const x0 = x[0], m = x[x.length - 1] - x0 + 1;
  const c = Math.max(KAPPA * quantile95(y), 1e-9);
  const z = y.map((v) => Math.log(v + c));
  const idx = x.map((t) => Math.round(t - x0));
  const gw = gapWeights(x);
  let w = gw.slice(), f = null;
  for (let r = 0; r < ROUNDS; r++) {
    f = solveL1(idx, z, w, m, LAMBDA);
    w = x.map((_, i) => gw[i] * 5 / (4 + ((z[i] - f[idx[i]]) / SIGMA) ** 2));
  }
  return Array.from(f, (v) => Math.max(0, Math.exp(v) - c));
}
