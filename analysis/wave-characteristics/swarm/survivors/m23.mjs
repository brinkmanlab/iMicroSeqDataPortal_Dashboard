// Method 23: local linear (degree 1) Gaussian-kernel smoother on log(y + c), iterated twice (twicing).
// fit(x, y) returns one value per day from x[0] to x[last], on the original scale of y.
const H = 35;   // Gaussian kernel sd in days (fixed bandwidth)
const KAPPA = 0.05; // c = KAPPA x 95th percentile of y

const pct95 = (y) => {
  const s = Array.from(y).sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
};

// Local linear fit evaluated at points ts, from samples (xs, zs), Gaussian weights with sd h.
function smoothAt(xs, zs, ts, h) {
  return ts.map((t) => {
    let S0 = 0, S1 = 0, S2 = 0, T0 = 0, T1 = 0, near = 0, nearD = Infinity;
    for (let i = 0; i < xs.length; i++) {
      const d = xs[i] - t;
      if (Math.abs(d) < nearD) { nearD = Math.abs(d); near = zs[i]; }
      const w = Math.exp(-0.5 * (d / h) * (d / h));
      if (w < 1e-14) continue;
      S0 += w; S1 += w * d; S2 += w * d * d; T0 += w * zs[i]; T1 += w * d * zs[i];
    }
    if (!(S0 > 0)) return near; // no weight nearby: nearest sample
    const det = S0 * S2 - S1 * S1;
    if (det > 1e-9 * S0 * S0 * h * h) return (S2 * T0 - S1 * T1) / det; // intercept of weighted LS line
    return T0 / S0; // degenerate design: weighted mean
  });
}

export function fit(x, y) {
  const c = KAPPA * pct95(y) || 1e-6;
  const z = Array.from(y, (v) => Math.log(v + c));
  const days = [];
  for (let t = x[0]; t <= x[x.length - 1]; t++) days.push(t);
  // Pass 1: smooth the data; pass 2: smooth the residuals and add them back (twicing).
  const f1 = smoothAt(x, z, x, H);
  const r = z.map((v, i) => v - f1[i]);
  const a = smoothAt(x, z, days, H);
  const b = smoothAt(x, r, days, H);
  return days.map((_, k) => Math.max(0, Math.exp(a[k] + b[k]) - c));
}
