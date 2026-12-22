// Method 28: weekly geometric means first, then LOESS on the log scale with a fixed window.
// Self-contained: no imports. fit(x, y) returns one value per day from x[0] to x[x.length - 1].

const WINDOW = 196; // days, full width of the tricube kernel
const KAPPA = 0.01;  // c = KAPPA x 95th percentile of y

function quantile95(y) {
  const s = Float64Array.from(y).sort();
  const p = 0.95 * (s.length - 1), lo = Math.floor(p), hi = Math.ceil(p);
  return s[lo] + (s[hi] - s[lo]) * (p - lo);
}

// Solve A b = r (small dense system) by Gaussian elimination with partial pivoting. null when singular.
function solve(A, r) {
  const n = r.length, M = A.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    if (!(Math.abs(M[p][c]) > 1e-12)) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let i = c + 1; i < n; i++) {
      const f = M[i][c] / M[c][c];
      for (let k = c; k <= n; k++) M[i][k] -= f * M[c][k];
    }
  }
  const b = new Array(n).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    let s = M[i][n];
    for (let k = i + 1; k < n; k++) s -= M[i][k] * b[k];
    b[i] = s / M[i][i];
  }
  return b;
}

// Local polynomial (degree 2, falling back to 1 or a weighted mean) with tricube weights.
// Distances are centred on each grid day so the normal equations stay well conditioned.
function loess(x, z, grid, window) {
  const h = window / 2;
  return grid.map((t0) => {
    const S = [0, 0, 0, 0, 0], R = [0, 0, 0];
    let count = 0, near = 0, nearD = Infinity;
    for (let i = 0; i < x.length; i++) {
      const d = x[i] - t0, ad = Math.abs(d);
      if (ad < nearD) { nearD = ad; near = z[i]; }
      const u = ad / h;
      if (u >= 1) continue;
      const w = (1 - u * u * u) ** 3, d2 = d * d;
      count++;
      S[0] += w; S[1] += w * d; S[2] += w * d2; S[3] += w * d2 * d; S[4] += w * d2 * d2;
      R[0] += w * z[i]; R[1] += w * d * z[i]; R[2] += w * d2 * z[i];
    }
    if (count === 0) return near;
    if (count >= 4) {
      const b = solve([[S[0], S[1], S[2]], [S[1], S[2], S[3]], [S[2], S[3], S[4]]], R);
      if (b) return b[0];
    }
    if (count >= 2 && S[0] > 0) {
      const b = solve([[S[0], S[1]], [S[1], S[2]]], [R[0], R[1]]);
      if (b) return b[0];
    }
    return R[0] / S[0];
  });
}

export function fit(x, y) {
  const c = Math.max(KAPPA * quantile95(y), 1e-9 * Math.max(...y), 1e-12);
  // Weekly geometric means: mean of log(y + c) within each 7-day block, placed at the mean sampling day.
  const x0 = x[0], blocks = new Map();
  x.forEach((t, i) => {
    const k = Math.floor((t - x0) / 7);
    if (!blocks.has(k)) blocks.set(k, { t: 0, z: 0, n: 0 });
    const b = blocks.get(k);
    b.t += t; b.z += Math.log(y[i] + c); b.n++;
  });
  const wx = [], wz = [];
  for (const k of [...blocks.keys()].sort((a, b) => a - b)) {
    const b = blocks.get(k);
    wx.push(b.t / b.n); wz.push(b.z / b.n);
  }
  const grid = Array.from({ length: x.at(-1) - x0 + 1 }, (_, i) => x0 + i);
  return loess(wx, wz, grid, WINDOW).map((v) => Math.max(0, Math.exp(v) - c));
}
