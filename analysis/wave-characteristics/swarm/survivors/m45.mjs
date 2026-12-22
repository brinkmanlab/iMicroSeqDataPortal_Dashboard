// Method 45: bilateral filter (weights in time and in log value), then Gaussian smoothing.
// Works on log(y + c), c = 0.05 x 95th percentile of y. Output is back on the y scale, one value per day.
const HS = 22;    // time bandwidth of the bilateral filter (days)
const HR = 1.5;    // value bandwidth of the bilateral filter (natural log units)
const IT = 3;       // bilateral iterations (each re-centres weights on the current estimate)
const HS2 = 14;  // final Gaussian smoothing in time (days)

export function fit(x, y) {
  const n = x.length;
  const sorted = [...y].sort((a, b) => a - b);
  const p95 = sorted[Math.floor(0.95 * (n - 1))];
  const c = p95 > 0 ? 0.05 * p95 : 0.01;
  const L = y.map((v) => Math.log(v + c));

  const t0 = x[0];
  const T = x[n - 1] - t0 + 1;
  const CUT = 3 * HS;

  // initial estimate: plain Gaussian smoother in time
  let m = new Array(T).fill(NaN);
  let lo = 0;
  for (let g = 0; g < T; g++) {
    const t = t0 + g;
    while (lo < n && x[lo] < t - CUT) lo++;
    let sw = 0, sv = 0;
    for (let i = lo; i < n && x[i] <= t + CUT; i++) {
      const d = x[i] - t;
      const w = Math.exp(-(d * d) / (2 * HS * HS));
      sw += w; sv += w * L[i];
    }
    if (sw > 1e-12) m[g] = sv / sw;
  }
  // fill days with no samples nearby from the nearest earlier/later estimate
  fillGaps(m);

  // bilateral iterations: weights in time and in distance from current estimate
  for (let it = 0; it < IT; it++) {
    const nm = new Array(T);
    lo = 0;
    for (let g = 0; g < T; g++) {
      const t = t0 + g;
      while (lo < n && x[lo] < t - CUT) lo++;
      const mg = m[g];
      let sw = 0, sv = 0;
      for (let i = lo; i < n && x[i] <= t + CUT; i++) {
        const d = x[i] - t;
        const r = L[i] - mg;
        const w = Math.exp(-(d * d) / (2 * HS * HS) - (r * r) / (2 * HR * HR));
        sw += w; sv += w * L[i];
      }
      nm[g] = sw > 1e-12 ? sv / sw : mg;
    }
    m = nm;
  }

  // final Gaussian smoothing on the daily grid (edges renormalised)
  const K = Math.ceil(3 * HS2);
  const out = new Array(T);
  for (let g = 0; g < T; g++) {
    let sw = 0, sv = 0;
    const a = Math.max(0, g - K), b = Math.min(T - 1, g + K);
    for (let h = a; h <= b; h++) {
      const d = h - g;
      const w = Math.exp(-(d * d) / (2 * HS2 * HS2));
      sw += w; sv += w * m[h];
    }
    out[g] = Math.max(0, Math.exp(sv / sw) - c);
  }
  return out;
}

function fillGaps(m) {
  let last = NaN;
  for (let g = 0; g < m.length; g++) {
    if (Number.isNaN(m[g])) m[g] = last;
    else last = m[g];
  }
  // leading NaNs (before the first estimate): back-fill from the first valid value
  const first = m.find((v) => !Number.isNaN(v));
  for (let g = 0; g < m.length && Number.isNaN(m[g]); g++) m[g] = first;
}
