// Method 34: quantile (median) smoothing spline by iteratively reweighted least squares.
// Log(y + c) on a daily grid; second-difference penalty; L1 loss solved by IRLS with
// weights 1 / max(|residual|, EPS). Banded (bandwidth 2) Cholesky keeps each solve O(N).
const H = 18;          // smoothing scale in days: penalty kappa = H^4
const C_FRAC = 0.05;   // c = C_FRAC x 95th percentile of y
const EPS = 0.7;      // residual floor in log units for IRLS weights
const MAX_IT = 30;

export function fit(x, y) {
  const n = x.length;
  const x0 = x[0];
  const N = Math.max(1, Math.round(x[n - 1] - x0)); // grid nodes 0..N
  const sorted = Float64Array.from(y).sort();
  const p95 = sorted[Math.floor(0.95 * (n - 1))];
  const c = C_FRAC * p95 > 0 ? C_FRAC * p95 : 0.01;
  const z = Float64Array.from(y, (v) => Math.log(v + c));

  const k0 = new Int32Array(n), f = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const t = x[i] - x0;
    k0[i] = Math.min(Math.floor(t), N - 1);
    f[i] = t - k0[i];
  }

  const kappa = H ** 4;
  const lam = (n / (N + 1)) * kappa; // data density x kappa: penalty per day matches H in days

  // Penalty part of the normal matrix does not depend on the weights: build once.
  const P0 = new Float64Array(N + 1), P1 = new Float64Array(N + 1), P2 = new Float64Array(N + 1);
  const cv = [1, -2, 1];
  for (let r = 0; r <= N - 2; r++) {
    for (let a = 0; a < 3; a++) {
      for (let b = 0; b <= a; b++) {
        const coef = lam * cv[a] * cv[b];
        const i = r + a;
        if (a === b) P0[i] += coef;
        else if (a - b === 1) P1[i] += coef;
        else P2[i] += coef;
      }
    }
  }

  let theta = new Float64Array(N + 1);
  let w = new Float64Array(n).fill(1);
  for (let it = 0; it < MAX_IT; it++) {
    // Data part: rows (1-f) at k0 and f at k0+1, weight w.
    const M0 = Float64Array.from(P0), M1 = Float64Array.from(P1), M2 = P2.slice();
    const rhs = new Float64Array(N + 1);
    for (let i = 0; i < n; i++) {
      const k = k0[i], a = 1 - f[i], b = f[i], wi = w[i];
      M0[k] += wi * a * a;
      M0[k + 1] += wi * b * b;
      M1[k + 1] += wi * a * b;
      rhs[k] += wi * a * z[i];
      rhs[k + 1] += wi * b * z[i];
    }
    for (let i = 0; i <= N; i++) M0[i] += 1e-9;

    const next = solveBanded(M0, M1, M2, rhs, N + 1);
    let change = 0;
    for (let i = 0; i <= N; i++) change = Math.max(change, Math.abs(next[i] - theta[i]));
    theta = next;
    if (change < 1e-6) break;

    // New IRLS weights from residuals, normalised to mean 1.
    const wr = new Float64Array(n);
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const fi = theta[k0[i]] * (1 - f[i]) + theta[k0[i] + 1] * f[i];
      wr[i] = 1 / Math.max(Math.abs(z[i] - fi), EPS);
      sum += wr[i];
    }
    for (let i = 0; i < n; i++) wr[i] = (wr[i] * n) / sum;
    w = wr;
  }

  const out = new Array(N + 1);
  for (let d = 0; d <= N; d++) out[d] = Math.max(0, Math.exp(theta[d]) - c);
  return out;
}

// Solve symmetric positive definite banded system (bandwidth 2).
// M0[i] = M[i][i], M1[i] = M[i][i-1], M2[i] = M[i][i-2].
function solveBanded(M0, M1, M2, b, n) {
  const L0 = new Float64Array(n), L1 = new Float64Array(n), L2 = new Float64Array(n);
  const getM = (i, j) => {
    const d = i - j;
    return d === 0 ? M0[i] : d === 1 ? M1[i] : M2[i];
  };
  const getL = (i, j) => {
    const d = i - j;
    return d === 0 ? L0[i] : d === 1 ? L1[i] : L2[i];
  };
  for (let i = 0; i < n; i++) {
    for (let j = Math.max(0, i - 2); j < i; j++) {
      let s = getM(i, j);
      for (let k = Math.max(0, i - 2, j - 2); k < j; k++) s -= getL(i, k) * getL(j, k);
      const v = s / getL(j, j);
      if (i - j === 1) L1[i] = v;
      else L2[i] = v;
    }
    let s = M0[i];
    for (let k = Math.max(0, i - 2); k < i; k++) s -= getL(i, k) * getL(i, k);
    L0[i] = Math.sqrt(Math.max(s, 1e-12));
  }
  // forward: L y = b
  const yv = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let s = b[i];
    if (i >= 1) s -= L1[i] * yv[i - 1];
    if (i >= 2) s -= L2[i] * yv[i - 2];
    yv[i] = s / L0[i];
  }
  // backward: L^T x = y
  const xv = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = yv[i];
    if (i + 1 < n) s -= L1[i + 1] * xv[i + 1];
    if (i + 2 < n) s -= L2[i + 2] * xv[i + 2];
    xv[i] = s / L0[i];
  }
  return xv;
}









