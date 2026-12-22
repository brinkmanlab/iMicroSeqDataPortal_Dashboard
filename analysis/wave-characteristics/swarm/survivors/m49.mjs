// Method 49: gradient boosting of small regression trees in time (log scale), shrinkage, then Gaussian smoothing.
// Trees are fitted to residuals clipped at +-CLIP noise SD (outlier guard). Output: daily grid, original scale.
const KAPPA = 0.03; // offset c = KAPPA x 95th percentile of y
const M = 600; // boosting rounds
const ETA = 0.1; // shrinkage
const DEPTH = 3; // tree depth (up to 8 leaves)
const MINLEAF = 5; // minimum samples per leaf
const BW = 28; // Gaussian smoothing SD, days
const CLIP = 3; // residual clip, multiples of NOISE_SD
const NOISE_SD = 0.65; // natural-log noise SD

function p95(y) {
  const s = [...y].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
}

// Regression tree on one feature (time). t sorted ascending; r residuals; range [lo, hi).
function growTree(t, r, lo, hi, depth) {
  const n = hi - lo;
  let sum = 0;
  for (let i = lo; i < hi; i++) sum += r[i];
  const mean = sum / n;
  if (depth === 0 || n < 2 * MINLEAF) return { value: mean };
  let best = -1, bestGain = 0, sl = 0;
  for (let k = lo + 1; k < hi; k++) {
    sl += r[k - 1];
    const nl = k - lo, nr = hi - k;
    if (nl < MINLEAF || nr < MINLEAF || t[k] === t[k - 1]) continue;
    const sr = sum - sl;
    const gain = (sl * sl) / nl + (sr * sr) / nr - (sum * sum) / n;
    if (gain > bestGain) { bestGain = gain; best = k; }
  }
  if (best < 0) return { value: mean };
  return {
    thr: (t[best - 1] + t[best]) / 2,
    left: growTree(t, r, lo, best, depth - 1),
    right: growTree(t, r, best, hi, depth - 1),
  };
}

function predTree(node, s) {
  while (node.thr !== undefined) node = s < node.thr ? node.left : node.right;
  return node.value;
}

export function fit(x, y) {
  const c = Math.max(KAPPA * p95(y), 1e-9 * Math.max(...y), 1e-12);
  const z = Float64Array.from(y, (v) => Math.log(v + c));
  const n = x.length;
  const base = z.reduce((a, b) => a + b, 0) / n;
  const F = new Float64Array(n).fill(base);
  const lim = CLIP * NOISE_SD;
  const trees = [];
  const r = new Float64Array(n);
  for (let m = 0; m < M; m++) {
    for (let i = 0; i < n; i++) r[i] = Math.max(-lim, Math.min(lim, z[i] - F[i]));
    const tree = growTree(x, r, 0, n, DEPTH);
    trees.push(tree);
    for (let i = 0; i < n; i++) F[i] += ETA * predTree(tree, x[i]);
  }
  // Boosted curve on the daily grid
  const x0 = x[0], G = x[n - 1] - x0 + 1;
  const g = new Float64Array(G);
  for (let d = 0; d < G; d++) {
    let v = base;
    for (const tr of trees) v += ETA * predTree(tr, x0 + d);
    g[d] = v;
  }
  // Gaussian smoothing on the daily grid, truncated at 3 BW, renormalised at the ends
  const K = Math.ceil(3 * BW);
  const w = Array.from({ length: 2 * K + 1 }, (_, k) => Math.exp(-0.5 * ((k - K) / BW) ** 2));
  const out = new Array(G);
  for (let d = 0; d < G; d++) {
    let s = 0, ws = 0;
    for (let k = -K; k <= K; k++) {
      const j = d + k;
      if (j < 0 || j >= G) continue;
      s += w[k + K] * g[j];
      ws += w[k + K];
    }
    out[d] = Math.max(0, Math.exp(s / ws) - c);
  }
  return out;
}
