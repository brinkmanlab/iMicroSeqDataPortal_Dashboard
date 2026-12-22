// Method 71: correct for known asymmetry. A 196-day log LOESS (degree 2, tricube) is smoothed, waves are found with
// lib.waves (fold 2), and each peak date is shifted by K x (decline time - rise time), where rise = peak - on50 and
// decline = off50 - peak. K is tuned. Only the peak date is shifted; onset and end are left as found.
import { waves } from '../../lib.mjs';

const WINDOW = 196; // days, full width of the tricube kernel
const KAPPA = 0.01; // offset c = KAPPA x 95th percentile of y
const K = 0.05; // tuned share of (decline - rise) added to the peak date

const quant95 = (y) => {
  const s = Float64Array.from(y).sort();
  return s[Math.min(s.length - 1, Math.floor(0.95 * (s.length - 1)))];
};

const det3 = (m) =>
  m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) -
  m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) +
  m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);

// Local quadratic regression on z (log scale) at each grid day, tricube weights with half-width WINDOW / 2.
function loessLog(x, z, grid) {
  const h = WINDOW / 2;
  const out = new Float64Array(grid.length).fill(NaN);
  for (let g = 0; g < grid.length; g++) {
    const t0 = grid[g];
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, r0 = 0, r1 = 0, r2 = 0;
    for (let i = 0; i < x.length; i++) {
      const u = Math.abs(x[i] - t0) / h;
      if (u >= 1) continue;
      const w = (1 - u * u * u) ** 3, d = x[i] - t0, d2 = d * d;
      s0 += w; s1 += w * d; s2 += w * d2; s3 += w * d2 * d; s4 += w * d2 * d2;
      r0 += w * z[i]; r1 += w * d * z[i]; r2 += w * d2 * z[i];
    }
    if (s0 < 1e-9) continue;
    const M = [[s0, s1, s2], [s1, s2, s3], [s2, s3, s4]];
    const D = det3(M);
    if (Math.abs(D) > 1e-12 * s0 ** 3) {
      const Mc = M.map((row, r) => row.map((v, c) => (c === 0 ? [r0, r1, r2][r] : v)));
      out[g] = det3(Mc) / D;
    } else {
      out[g] = r0 / s0; // too few distinct days for a quadratic: weighted mean
    }
  }
  // Fill any grid days without data from the nearest fitted day.
  let last = -1;
  for (let g = 0; g < grid.length; g++) if (Number.isFinite(out[g])) last = g;
  if (last < 0) return out.fill(0);
  let next = out.findIndex((v) => Number.isFinite(v));
  for (let g = 0; g < grid.length; g++) {
    if (Number.isFinite(out[g])) { next = g; continue; }
    const prev = out.subarray(0, g).findLastIndex((v) => Number.isFinite(v));
    const pa = prev >= 0 ? prev : next;
    const nb = next > g ? next : pa;
    out[g] = Math.abs(g - pa) <= Math.abs(nb - g) ? out[pa] : out[nb];
  }
  return out;
}

export function detect(x, y) {
  const c = Math.max(KAPPA * quant95(y), 1e-9 * Math.max(...y), 1e-12);
  const z = Array.from(y, (v) => Math.log(v + c));
  const grid = Array.from({ length: x.at(-1) - x[0] + 1 }, (_, i) => x[0] + i);
  const sm = loessLog(x, z, grid);
  const f = Float64Array.from(sm, (v) => Math.max(0, Math.exp(Math.min(v, 700)) - c));
  return waves(f, x[0], 2).map((w) => {
    const rise = w.peak - w.on50, decline = w.off50 - w.peak;
    return { peak: w.peak + K * (decline - rise), on50: w.on50, off50: w.off50 };
  });
}
