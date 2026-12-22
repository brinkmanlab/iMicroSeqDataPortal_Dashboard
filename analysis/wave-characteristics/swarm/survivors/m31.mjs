// m31: first-order (random walk) plus second-order difference penalty on log(y + c), daily grid.
// Minimises  sum_i (z_i - g(t_i))^2 + a * sum_k (g[k+1] - g[k])^2 + b * sum_k (g[k+2] - 2 g[k+1] + g[k])^2
// Normal equations form a symmetric pentadiagonal system, solved by banded Cholesky.
// b = rho * H^4 (second-order scale H days), a = rho * H^2 * S1 (first-order share), rho = samples per day.

const C_FRAC = 0.05; // c = C_FRAC * 95th percentile of y
const H = 18;    // days: smoothing scale of the second-order penalty
const S1 = 0.1;    // first-order penalty relative to second-order penalty

function p95(y) {
  const s = Array.from(y).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
}

export function fit(x, y) {
  const c = Math.max(C_FRAC * p95(y), 1e-9);
  const t0 = x[0];
  const n = Math.round(x[x.length - 1] - t0) + 1;
  const sw = new Float64Array(n); // data weight per day
  const sz = new Float64Array(n); // sum of log values per day
  for (let i = 0; i < x.length; i++) {
    const k = Math.round(x[i] - t0);
    sw[k] += 1;
    sz[k] += Math.log(y[i] + c);
  }
  const rho = x.length / n;
  const b = rho * H ** 4;
  const a = rho * H ** 2 * S1;

  // Symmetric band storage: diag[i] = A[i][i], d1[i] = A[i][i+1], d2[i] = A[i][i+2]
  const diag = new Float64Array(n), d1 = new Float64Array(n), d2 = new Float64Array(n);
  const addRow = (p, coef, s) => {
    for (let i = 0; i < coef.length; i++)
      for (let j = i; j < coef.length; j++) {
        const v = s * coef[i] * coef[j];
        if (j === i) diag[p + i] += v;
        else if (j - i === 1) d1[p + i] += v;
        else d2[p + i] += v;
      }
  };
  for (let k = 0; k < n - 1; k++) addRow(k, [-1, 1], a);
  for (let k = 0; k < n - 2; k++) addRow(k, [1, -2, 1], b);
  const rhs = new Float64Array(n);
  for (let k = 0; k < n; k++) {
    diag[k] += sw[k];
    rhs[k] = sz[k];
  }

  const A = (i, j) => {
    const d = i - j;
    if (d === 0) return diag[i];
    if (d === 1) return d1[j];
    if (d === 2) return d2[j];
    return 0;
  };

  // Banded Cholesky A = L L'; Lb[i][d] = L[i][i - d], d = 0..2
  const Lb = [];
  for (let i = 0; i < n; i++) Lb.push([0, 0, 0]);
  const L = (i, k) => Lb[i][i - k];
  for (let j = 0; j < n; j++) {
    let s = A(j, j);
    for (let k = Math.max(0, j - 2); k < j; k++) s -= L(j, k) ** 2;
    const ljj = Math.sqrt(s);
    Lb[j][0] = ljj;
    for (let i = j + 1; i <= Math.min(n - 1, j + 2); i++) {
      let t = A(i, j);
      for (let k = Math.max(0, i - 2); k < j; k++) t -= L(i, k) * L(j, k);
      Lb[i][i - j] = t / ljj;
    }
  }

  // Forward then backward substitution
  const v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = rhs[i];
    for (let k = Math.max(0, i - 2); k < i; k++) s -= L(i, k) * v[k];
    v[i] = s / Lb[i][0];
  }
  const g = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = v[i];
    for (let k = i + 1; k <= Math.min(n - 1, i + 2); k++) s -= L(k, i) * g[k];
    g[i] = s / Lb[i][0];
  }

  const out = new Array(n);
  for (let k = 0; k < n; k++) out[k] = Math.max(0, Math.exp(g[k]) - c);
  return out;
}
