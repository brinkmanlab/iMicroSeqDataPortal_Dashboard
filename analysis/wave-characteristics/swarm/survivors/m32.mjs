// Method 32: penalized spline on log(y + c) with a penalty that varies over time, two passes.
// Pass 1: constant penalty, Student-t robust weights. Pass 2: penalty lowered where the pass-1 curve changes fast.
const KAPPA = 0.03; // c = KAPPA x 95th percentile of y
const LAM = 10 ** 5; // base penalty (daily grid, sample weights = days represented)
const R0 = 0.02; // log units per day at which the penalty is halved
const FLOOR = 0.2; // lowest penalty as a share of LAM
const SMOOTH = 7; // half-width (days) of the moving average on the slope
const ROB = 3; // robust reweighting rounds per pass

function quant(v, p) {
  const s = [...v].sort((a, b) => a - b);
  const h = (s.length - 1) * p, lo = Math.floor(h);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (h - lo);
}
function median(v) {
  return quant(v, 0.5);
}

// Weights: days each sample stands for (capped at 10), so daily and weekly series share one penalty scale.
function gapWeights(x) {
  return x.map((t, i) => {
    const next = x[i + 1] ?? t + (t - x[i - 1]);
    const prev = x[i - 1] ?? t - (next - t);
    return Math.min(10, (next - prev) / 2);
  });
}

// Penalized least squares with second-difference penalty lam[k] centred on grid point k+1.
// Pentadiagonal system A f = b, A = W + sum_k lam_k d_k d_k', solved by banded Cholesky.
function solvePenalized(xi, zs, ws, m, lam) {
  const a0 = new Float64Array(m), a1 = new Float64Array(m), a2 = new Float64Array(m), b = new Float64Array(m);
  for (let i = 0; i < xi.length; i++) {
    const k = xi[i];
    a0[k] += ws[i];
    b[k] += ws[i] * zs[i];
  }
  for (let k = 0; k + 2 < m; k++) {
    const L = lam[k];
    a0[k] += L; a0[k + 1] += 4 * L; a0[k + 2] += L;
    a1[k] -= 2 * L; a1[k + 1] -= 2 * L;
    a2[k] += L;
  }
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m), f = new Float64Array(m);
  for (let i = 0; i < m; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / l0[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    l0[i] = Math.sqrt(Math.max(a0[i] - l1[i] * l1[i] - l2[i] * l2[i], 1e-14 * a0[i]));
  }
  for (let i = 0; i < m; i++) {
    f[i] = (b[i] - (i >= 1 ? l1[i] * f[i - 1] : 0) - (i >= 2 ? l2[i] * f[i - 2] : 0)) / l0[i];
  }
  for (let i = m - 1; i >= 0; i--) {
    f[i] = (f[i] - (i + 1 < m ? l1[i + 1] * f[i + 1] : 0) - (i + 2 < m ? l2[i + 2] * f[i + 2] : 0)) / l0[i];
  }
  return f;
}

// Robust fit: Student-t (4 df) weights from residual scale, a few rounds.
function robustPass(xi, zs, ws0, m, lam) {
  let ws = ws0, f = solvePenalized(xi, zs, ws, m, lam);
  for (let r = 0; r < ROB; r++) {
    const res = xi.map((k, i) => zs[i] - f[k]);
    const s = Math.max(median(res.map(Math.abs)) / 0.6745, 0.05);
    ws = ws0.map((w, i) => w * 5 / (4 + (res[i] / s) ** 2));
    f = solvePenalized(xi, zs, ws, m, lam);
  }
  return f;
}

// Penalty per second-difference centre: lower where the pass-1 curve changes fast (slope in log units per day).
function timeVaryingLambda(f1, m) {
  const slope = new Float64Array(m);
  for (let k = 1; k + 1 < m; k++) slope[k] = Math.abs(f1[k + 1] - f1[k - 1]) / 2;
  const sm = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    let s = 0, n = 0;
    for (let j = Math.max(0, k - SMOOTH); j <= Math.min(m - 1, k + SMOOTH); j++) { s += slope[j]; n++; }
    sm[k] = s / n;
  }
  const lam = new Float64Array(Math.max(m - 2, 0));
  for (let k = 0; k < lam.length; k++) {
    const r = sm[k + 1] / R0;
    lam[k] = LAM * Math.max(FLOOR, 1 / (1 + r * r));
  }
  return lam;
}

export function fit(x, y) {
  const n = x.length;
  const x0 = x[0], m = x[n - 1] - x0 + 1;
  const c = Math.max(KAPPA * quant(y, 0.95), 1e-9 * Math.max(...y), 1e-12);
  const zs = Float64Array.from(y, (v) => Math.log(v + c));
  const xi = Array.from(x, (t) => t - x0);
  const ws = gapWeights(x);
  if (m < 3) return Array.from({ length: m }, () => Math.max(0, Math.exp(zs[0]) - c));
  const flat = new Float64Array(m - 2).fill(LAM);
  const f1 = robustPass(xi, zs, ws, m, flat);
  const f2 = robustPass(xi, zs, ws, m, timeVaryingLambda(f1, m));
  return Array.from(f2, (z) => Math.max(0, Math.exp(Math.min(z, 700)) - c));
}
