// Method 29: weekly medians of log(y + c), then a penalized spline (Whittaker, REML penalty) on the daily grid.
import { remlFit, offset } from '../../lib.mjs';

const KAPPA = 0.05; // c = 0.05 x 95th percentile of y
const MIN_LAMBDA = 10000;

function median(a) {
  const s = [...a].sort((p, q) => p - q), n = s.length;
  return n % 2 ? s[n >> 1] : (s[n / 2 - 1] + s[n / 2]) / 2;
}

export function fit(x, y) {
  const x0 = x[0], m = x[x.length - 1] - x0 + 1;
  const c = offset(y, KAPPA);
  const bins = new Map();
  x.forEach((t, i) => {
    const k = Math.floor((t - x0) / 7);
    if (!bins.has(k)) bins.set(k, []);
    bins.get(k).push(i);
  });
  const xw = [], zw = [];
  for (const k of [...bins.keys()].sort((a, b) => a - b)) {
    const idx = bins.get(k);
    xw.push(Math.round(idx.reduce((s, i) => s + x[i], 0) / idx.length));
    zw.push(median(idx.map((i) => Math.log(y[i] + c))));
  }
  const r = remlFit(xw, zw, x0, m, MIN_LAMBDA);
  return Array.from(r.f, (v) => Math.max(0, Math.exp(v) - c));
}
