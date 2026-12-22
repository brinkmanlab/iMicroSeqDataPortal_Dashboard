// Method 30: third-order-difference penalised smoother on log(y + c), daily grid.
// Minimises sum_i w_i (z_i - f_day(i))^2 + lambda * sum_t (third difference of f)^2, solved as a banded
// (bandwidth 3) Cholesky system. Student-t weights (4 df), 3 rounds, down-weight outliers.
const KAPPA = 0.05;     // c = KAPPA x 95th percentile of y
const LOG10_LAMBDA = 6.5; // fixed penalty on the daily grid
const NU = 4;           // Student-t degrees of freedom for the robust weights
const B = 3;            // half-bandwidth of the third-difference penalty

const quantile = (v, p) => {
  const s = Float64Array.from(v).sort();
  const h = (s.length - 1) * p, lo = Math.floor(h);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (h - lo);
};
const median = (v) => quantile(v, 0.5);

// Solve (W + lambda D'D) f = b. A stored as band: Ab[i*4 + d] = A(i, i-d), d = 0..3.
function solveBanded(diagW, rhs, lambda, m) {
  const Ab = new Float64Array(m * 4);
  for (let i = 0; i < m; i++) Ab[i * 4] = diagW[i];
  // Penalty: rows of the third-difference operator, each (-1, 3, -3, 1) at i..i+3.
  const d = [-1, 3, -3, 1];
  for (let i = 0; i + 3 < m; i++) {
    for (let a = 0; a < 4; a++) {
      for (let b = 0; b <= a; b++) {
        // entry (i+a, i+b), lower triangle: row i+a, offset a-b
        Ab[(i + a) * 4 + (a - b)] += lambda * d[a] * d[b];
      }
    }
  }
  // Banded Cholesky A = L L'. L stored in the same layout: Lb[i*4 + d] = L(i, i-d).
  const L = new Float64Array(m * 4);
  for (let i = 0; i < m; i++) {
    for (let j = Math.max(0, i - B); j <= i; j++) {
      let s = Ab[i * 4 + (i - j)];
      for (let k = Math.max(0, i - B, j - B); k < j; k++) s -= L[i * 4 + (i - k)] * L[j * 4 + (j - k)];
      if (j === i) {
        if (!(s > 0)) s = 1e-12;
        L[i * 4] = Math.sqrt(s);
      } else {
        L[i * 4 + (i - j)] = s / L[j * 4];
      }
    }
  }
  // Forward substitution L y = rhs.
  const y = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    let s = rhs[i];
    for (let k = Math.max(0, i - B); k < i; k++) s -= L[i * 4 + (i - k)] * y[k];
    y[i] = s / L[i * 4];
  }
  // Back substitution L' f = y.
  const f = new Float64Array(m);
  for (let i = m - 1; i >= 0; i--) {
    let s = y[i];
    for (let k = i + 1; k <= Math.min(m - 1, i + B); k++) s -= L[k * 4 + (k - i)] * f[k];
    f[i] = s / L[i * 4];
  }
  return f;
}

export function fit(x, y) {
  const x0 = x[0], m = x[x.length - 1] - x0 + 1;
  const c = Math.max(KAPPA * quantile(y, 0.95), 1e-9 * Math.max(...y), 1e-12);
  const z = y.map((v) => Math.log(v + c));
  const lambda = 10 ** LOG10_LAMBDA;
  const idx = x.map((t) => t - x0);
  const sw = new Float64Array(x.length).fill(1); // per-sample robust weights
  let f = null;
  for (let round = 0; round < 3; round++) {
    const diagW = new Float64Array(m), rhs = new Float64Array(m);
    for (let i = 0; i < x.length; i++) {
      diagW[idx[i]] += sw[i];
      rhs[idx[i]] += sw[i] * z[i];
    }
    f = solveBanded(diagW, rhs, lambda, m);
    const r = z.map((v, i) => v - f[idx[i]]);
    const s = Math.max(median(r.map(Math.abs)) / 0.6745, 1e-6);
    for (let i = 0; i < x.length; i++) sw[i] = (NU + 1) / (NU + (r[i] / s) ** 2);
  }
  const out = new Array(m);
  for (let i = 0; i < m; i++) out[i] = Math.max(0, Math.exp(Math.min(f[i], 700)) - c);
  return out;
}
