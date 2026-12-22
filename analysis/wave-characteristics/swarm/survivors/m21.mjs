// Method 21: LOESS of degree 3 on log(y + c), fixed window in days.
// Local cubic weighted least squares at each daily grid point, tricube weights on a fixed half-width h = WINDOW / 2 days.
// Where fewer than 5 samples fall inside h, the half-width is widened to the 5th nearest sample.
const WINDOW = 196; // days, full window width
const KAPPA = 0.03; // c = KAPPA x 95th percentile of y

function offsetC(y) {
  const s = Float64Array.from(y).sort();
  const p95 = s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
  return Math.max(KAPPA * p95, 1e-9 * s[s.length - 1], 1e-12);
}

// Solve the 4x4 system A b = r by Gaussian elimination with partial pivoting.
function solve4(A, r) {
  const n = 4, M = A.map((row, i) => [...row, r[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let i = c + 1; i < n; i++) if (Math.abs(M[i][c]) > Math.abs(M[p][c])) p = i;
    [M[c], M[p]] = [M[p], M[c]];
    const d = M[c][c];
    if (!(Math.abs(d) > 1e-300)) return null;
    for (let i = c + 1; i < n; i++) {
      const f = M[i][c] / d;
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

function loessCubic(x, z, grid, win) {
  const n = x.length, h0 = win / 2;
  const out = new Float64Array(grid.length);
  const d = new Float64Array(n);
  for (let g = 0; g < grid.length; g++) {
    const t = grid[g];
    for (let i = 0; i < n; i++) d[i] = Math.abs(x[i] - t);
    let h = h0;
    const sorted = Float64Array.from(d).sort();
    const kth = sorted[Math.min(4, n - 1)];
    if (sorted.length && kth > h) h = kth; // too few samples inside the window: widen it
    if (!(h > 0)) h = 1;
    const A = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    const r = [0, 0, 0, 0];
    for (let i = 0; i < n; i++) {
      const q = d[i] / h;
      if (q >= 1) continue;
      const w = (1 - q * q * q) ** 3;
      const u = (x[i] - t) / h;
      const p = [1, u, u * u, u * u * u];
      for (let a = 0; a < 4; a++) {
        r[a] += w * p[a] * z[i];
        for (let b = 0; b < 4; b++) A[a][b] += w * p[a] * p[b];
      }
    }
    for (let a = 0; a < 4; a++) A[a][a] += 1e-10; // numerical guard
    const beta = solve4(A, r);
    out[g] = beta ? beta[0] : NaN;
  }
  // Fill any failed solve from the nearest finite neighbour.
  for (let g = 0; g < out.length; g++) {
    if (!Number.isFinite(out[g])) {
      let k = 1;
      while (!Number.isFinite(out[g - k]) && !Number.isFinite(out[g + k])) k++;
      out[g] = Number.isFinite(out[g - k]) ? out[g - k] : out[g + k];
    }
  }
  return out;
}

export function fit(x, y) {
  const c = offsetC(y);
  const z = y.map((v) => Math.log(v + c));
  const grid = Array.from({ length: x[x.length - 1] - x[0] + 1 }, (_, i) => x[0] + i);
  const f = loessCubic(x, z, grid, WINDOW);
  return Array.from(f, (v) => Math.max(0, Math.exp(Math.min(v, 700)) - c));
}
