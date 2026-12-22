// m01-gp: Gaussian process regression on log(y + c), Matern 5/2 kernel.
// 1. Slowly varying mean: Gaussian-kernel smoother (bandwidth 60 d) on log scale, removed before the GP.
// 2. Hyperparameters by marginal likelihood on a sub-sample: length scale ell (grid) and signal/noise ratio.
//    Noise SD from close pairs of residuals (lib-style diff estimate), clamped.
// 3. Local-window GP prediction (K nearest samples per day) keeps it fast for 700 samples over 5 years.
// 4. Stuck (most common, repeated) values get 9x noise variance; two robust passes down-weight outliers.
// Output: one value per day from x[0] to x[last], original scale.

const SQ5 = Math.sqrt(5);
const KHALF = 50;      // nearest samples used for each predicted day
const HBAND = 150;      // mean-removal bandwidth, days
const ELLS = [84, 112, 168, 224, 280];
const RATIOS = [0.3, 1, 3];

const kern = (r, l) => { const a = SQ5 * r / l; return (1 + a + a * a / 3) * Math.exp(-a); }; // Matern 5/2, unit variance

function chol(A, n) { // in place, lower triangle, row-major; false if not positive definite
  for (let j = 0; j < n; j++) {
    let s = A[j * n + j];
    for (let k = 0; k < j; k++) s -= A[j * n + k] * A[j * n + k];
    if (!(s > 0)) return false;
    const d = Math.sqrt(s);
    A[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let t = A[i * n + j];
      for (let k = 0; k < j; k++) t -= A[i * n + k] * A[j * n + k];
      A[i * n + j] = t / d;
    }
  }
  return true;
}

function cholSolve(L, n, b) { // solves (L L') x = b, in place
  for (let i = 0; i < n; i++) { let s = b[i]; for (let k = 0; k < i; k++) s -= L[i * n + k] * b[k]; b[i] = s / L[i * n + i]; }
  for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let k = i + 1; k < n; k++) s -= L[k * n + i] * b[k]; b[i] = s / L[i * n + i]; }
  return b;
}

const quant = (y, q) => { const s = Float64Array.from(y).sort(); return s[Math.floor(q * (s.length - 1))]; };

// Negative log marginal likelihood of residuals r with kernel sf2*k(ell) + nv (per-sample noise variance).
function negLogLik(x, r, nv, ell, sf2) {
  const n = x.length, A = new Float64Array(n * n), b = Float64Array.from(r);
  for (let i = 0; i < n; i++) for (let j = 0; j <= i; j++) {
    const v = sf2 * kern(Math.abs(x[i] - x[j]), ell) + (i === j ? nv[i] : 0);
    A[i * n + j] = v; A[j * n + i] = v;
  }
  if (!chol(A, n)) return Infinity;
  cholSolve(A, n, b); // A now holds L, b holds alpha = K^-1 r
  let q = 0, ld = 0;
  for (let i = 0; i < n; i++) { q += r[i] * b[i]; ld += Math.log(A[i * n + i]); }
  return 0.5 * q + ld + 0.5 * n * Math.log(2 * Math.PI);
}

// GP posterior mean on the grid, using the K nearest samples of each grid day.
function predictLocal(x, r, nv, ell, sf2, grid, K) {
  const n = x.length, out = new Float64Array(grid.length), cut = 3 * ell, idx = new Int32Array(K);
  let p = 0;
  for (let g = 0; g < grid.length; g++) {
    const t = grid[g];
    while (p < n && x[p] < t) p++;
    let lo = p - 1, hi = p, m = 0;
    while (m < K && (lo >= 0 || hi < n)) {
      if (hi >= n || (lo >= 0 && t - x[lo] <= x[hi] - t)) idx[m++] = lo--;
      else idx[m++] = hi++;
    }
    if (m === 0 || Math.abs(x[idx[0]] - t) > cut) continue;
    const A = new Float64Array(m * m), b = new Float64Array(m);
    for (let i = 0; i < m; i++) {
      for (let j = 0; j <= i; j++) {
        const v = sf2 * kern(Math.abs(x[idx[i]] - x[idx[j]]), ell);
        A[i * m + j] = v; A[j * m + i] = v;
      }
      A[i * m + i] += nv[idx[i]];
      b[i] = r[idx[i]];
    }
    if (!chol(A, m)) continue;
    cholSolve(A, m, b);
    let s = 0;
    for (let i = 0; i < m; i++) s += sf2 * kern(Math.abs(x[idx[i]] - t), ell) * b[i];
    out[g] = s;
  }
  return out;
}

export function fit(x, y) {
  const n = x.length, x0 = x[0], G = x[n - 1] - x0 + 1;
  const c = Math.max(0.05 * quant(y, 0.95), 1e-6);
  const z = Float64Array.from(y, (v) => Math.log(v + c));
  const grid = Float64Array.from({ length: G }, (_, k) => x0 + k);

  // Slowly varying mean on log scale.
  const trend = (tt) => Float64Array.from(tt, (t) => {
    let sw = 0, s = 0;
    for (let i = 0; i < n; i++) { const d = (x[i] - t) / HBAND, w = Math.exp(-0.5 * d * d); sw += w; s += w * z[i]; }
    return sw > 1e-300 ? s / sw : 0;
  });
  const tS = trend(x), tG = trend(grid);
  const r = Float64Array.from(z, (v, i) => v - tS[i]);

  // Noise SD from pairs at most 8 days apart (autocorrelation makes this a rough value).
  const dif = [];
  for (let i = 1; i < n; i++) if (x[i] - x[i - 1] <= 8) dif.push(Math.abs(r[i] - r[i - 1]));
  dif.sort((a, b) => a - b);
  let sn = dif.length >= 10 ? dif[dif.length >> 1] / 0.6745 / Math.SQRT2 : 0.65;
  sn = Math.min(1.2, Math.max(0.2, sn));
  const base = new Float64Array(n).fill(sn * sn);

  // Hyperparameters by marginal likelihood on an evenly spaced sub-sample of up to 250 samples.
  const stride = Math.max(1, Math.ceil(n / 250));
  const sx = [], sr = [];
  for (let i = 0; i < n; i += stride) { sx.push(x[i]); sr.push(r[i]); }
  const sxA = Float64Array.from(sx), srA = Float64Array.from(sr), snv = new Float64Array(sx.length).fill(sn * sn);
  let best = { nll: Infinity, ell: 14, sf2: sn * sn };
  for (const ell of ELLS) for (const q of RATIOS) {
    const sf2 = q * sn * sn, v = negLogLik(sxA, srA, snv, ell, sf2);
    if (v < best.nll) best = { nll: v, ell, sf2 };
  }

  // Stuck values: the most common value, if repeated, is treated as a detection limit.
  const cnt = new Map();
  for (const v of y) cnt.set(v, (cnt.get(v) || 0) + 1);
  let stuckVal = null, sc = 0;
  for (const [v, k] of cnt) if (k > sc) { sc = k; stuckVal = v; }
  const stuck = sc >= 5 ? Uint8Array.from(y, (v) => (v === stuckVal ? 1 : 0)) : new Uint8Array(n);

  // Robust passes: per-sample noise inflated for large residuals (outliers) and stuck values.
  let nv = Float64Array.from(base, (b, i) => b * (stuck[i] ? 9 : 1));
  for (let pass = 0; pass < 2; pass++) {
    const fitS = predictLocal(x, r, nv, best.ell, best.sf2, x, KHALF);
    nv = Float64Array.from(base, (b, i) => {
      const e = (r[i] - fitS[i]) / (2.5 * sn);
      const m = Math.min(25, Math.max(1, e * e));
      return b * Math.max(m, stuck[i] ? 9 : 1);
    });
  }

  const gp = predictLocal(x, r, nv, best.ell, best.sf2, grid, KHALF);
  const out = new Array(G);
  for (let k = 0; k < G; k++) out[k] = Math.max(0, Math.exp(tG[k] + gp[k]) - c);
  return out;
}







