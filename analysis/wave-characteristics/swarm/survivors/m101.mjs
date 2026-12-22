// m101: annual seasonal harmonics (365-day period, K pairs, ridge) on log(y + c), plus a smooth remainder.
// Harmonic coefficients are ridge-penalised (intercept free); the remainder is a second-difference penalised curve on the daily grid.
// Student-t (4 df) robust weights, re-estimated over a few alternating rounds.
const K = 2;         // harmonic pairs (2-4)
const PERIOD = 365;   // days
const RIDGE = 1e-2;  // harmonic ridge, x sum of sample weights
const LOGLAM = 3.8;// remainder penalty, log10
const KAPPA = 0.05;   // offset c = KAPPA x 95th percentile of y
const ROUNDS = 3;

const q95 = (y) => {
  const s = Float64Array.from(y).sort();
  return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
};
const scaleOf = (r) => {
  const a = Float64Array.from(r, Math.abs).sort();
  return Math.max(1.4826 * a[a.length >> 1], 1e-6);
};
const tw = (r, s) => Float64Array.from(r, (v) => 5 / (4 + (v / s) ** 2));
const basis = (d) => {
  const row = [1];
  for (let k = 1; k <= K; k++) {
    const a = (2 * Math.PI * k * d) / PERIOD;
    row.push(Math.cos(a), Math.sin(a));
  }
  return row;
};
const dot = (a, b) => a.reduce((s, v, i) => s + v * b[i], 0);

// Gaussian elimination with partial pivoting for a small dense system.
function solve(A, b) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = M[r][n];
    for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k];
    x[r] = s / M[r][r];
  }
  return x;
}

// Weighted ridge fit of the annual harmonics to z.
function harmonic(x, z, w) {
  const p = 2 * K + 1;
  const A = Array.from({ length: p }, () => new Array(p).fill(0));
  const b = new Array(p).fill(0);
  const rows = Array.from(x, basis);
  let sw = 0;
  for (let i = 0; i < x.length; i++) {
    sw += w[i];
    const r = rows[i];
    for (let a = 0; a < p; a++) {
      b[a] += w[i] * r[a] * z[i];
      for (let c = 0; c < p; c++) A[a][c] += w[i] * r[a] * r[c];
    }
  }
  for (let a = 1; a < p; a++) A[a][a] += RIDGE * sw;
  const beta = solve(A, b);
  return { beta, fitted: rows.map((r) => dot(r, beta)) };
}

// Whittaker (second-difference) smoother on the daily grid 0..m-1. idx: grid index of each sample.
// Banded Cholesky of (W + lam D'D), D = second differences.
function whit(idx, z, w, m, lam) {
  const a0 = new Float64Array(m), a1 = new Float64Array(m), a2 = new Float64Array(m), b = new Float64Array(m);
  for (let i = 0; i < idx.length; i++) {
    const k = idx[i];
    a0[k] += w[i];
    b[k] += w[i] * z[i];
  }
  for (let i = 0; i + 2 < m; i++) {
    a0[i] += lam; a0[i + 1] += 4 * lam; a0[i + 2] += lam;
    a1[i] -= 2 * lam; a1[i + 1] -= 2 * lam;
    a2[i] += lam;
  }
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m), f = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / l0[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    l0[i] = Math.sqrt(Math.max(a0[i] - l1[i] * l1[i] - l2[i] * l2[i], 1e-12 * (a0[i] || 1)));
  }
  for (let i = 0; i < m; i++) {
    f[i] = (b[i] - (i >= 1 ? l1[i] * f[i - 1] : 0) - (i >= 2 ? l2[i] * f[i - 2] : 0)) / l0[i];
  }
  for (let i = m - 1; i >= 0; i--) {
    f[i] = (f[i] - (i + 1 < m ? l1[i + 1] * f[i + 1] : 0) - (i + 2 < m ? l2[i + 2] * f[i + 2] : 0)) / l0[i];
  }
  return f;
}

export function fit(x, y) {
  const c = Math.max(KAPPA * q95(y), 1e-9);
  const z = Float64Array.from(y, (v) => Math.log(v + c));
  const x0 = x[0], m = x[x.length - 1] - x0 + 1;
  const idx = Int32Array.from(x, (t) => t - x0);
  const lam = 10 ** LOGLAM;

  let w = new Float64Array(z.length).fill(1);
  let rem = new Float64Array(m); // remainder on the daily grid
  let h = harmonic(x, z, w);
  for (let it = 0; it < ROUNDS; it++) {
    const remS = Float64Array.from(idx, (k) => rem[k]);
    h = harmonic(x, z.map((v, i) => v - remS[i]), w);
    const r = z.map((v, i) => v - h.fitted[i]);
    rem = whit(idx, r, w, m, lam);
    const e = z.map((v, i) => v - h.fitted[i] - rem[idx[i]]);
    w = tw(e, scaleOf(e));
  }

  const out = new Array(m);
  for (let k = 0; k < m; k++) {
    const eta = dot(basis(x0 + k), h.beta) + rem[k];
    out[k] = Math.max(0, Math.exp(Math.min(eta, 700)) - c);
  }
  return out;
}
