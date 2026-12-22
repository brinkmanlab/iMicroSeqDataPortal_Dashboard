// Method 69: peak date by a parabola through the top of the log smooth, averaged with the wave midpoint.
// Wave finding: 196-day log LOESS (as the reference), waves() with the standard 2-fold prominence rule.
import { METHODS, waves, offset } from '../../lib.mjs';

const KAPPA = 0.03; // log(y + c), c = KAPPA x 95th percentile
const WIN = 196; // LOESS window, days
const PAR = 35; // half-width of the window around the peak for the parabola, days
const MIX = 1; // weight on the parabola peak; (1 - MIX) on the midpoint

// Solve a 3x3 linear system by Gaussian elimination. Returns null if singular.
function solve3(A, b) {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(M[r][i]) > Math.abs(M[piv][i])) piv = r;
    if (Math.abs(M[piv][i]) < 1e-12) return null;
    [M[i], M[piv]] = [M[piv], M[i]];
    for (let r = 0; r < 3; r++) {
      if (r === i) continue;
      const k = M[r][i] / M[i][i];
      for (let j = i; j < 4; j++) M[r][j] -= k * M[i][j];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

export function detect(x, y) {
  const c = offset(y, KAPPA);
  const f = METHODS.logwin.fit(x, y, WIN, KAPPA); // daily grid, original scale
  const z = Float64Array.from(f, (v) => Math.log(v + c)); // log scale smooth
  const x0 = x[0];
  return waves(f, x0, 2, 0.1).map((w) => {
    const p = w.peak - x0;
    const lo = Math.max(0, p - PAR), hi = Math.min(z.length - 1, p + PAR);
    // Least-squares quadratic v = a + b d + c d^2 on the log smooth, d = day - peak
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0;
    for (let i = lo; i <= hi; i++) {
      const d = i - p, v = z[i];
      s0++; s1 += d; s2 += d * d; s3 += d ** 3; s4 += d ** 4;
      t0 += v; t1 += d * v; t2 += d * d * v;
    }
    const coef = solve3([[s0, s1, s2], [s1, s2, s3], [s2, s3, s4]], [t0, t1, t2]);
    let dv = 0;
    if (coef && coef[2] < -1e-12) dv = Math.min(PAR, Math.max(-PAR, -coef[1] / (2 * coef[2])));
    const parabola = x0 + p + dv;
    const mid = (w.on50 + w.off50) / 2;
    return { peak: MIX * parabola + (1 - MIX) * mid, on50: w.on50, off50: w.off50 };
  });
}
