// Method 13: two-stage wave detection.
// Stage 1: 196-day LOESS on log(y + c) (METHODS.logwin), waves found by waves() on the daily curve.
// Stage 2: each peak date re-estimated locally within +-HALF days of the stage-1 peak, by a
//          robust (bisquare IRLS, tricube base weights) quadratic fit to either the raw log samples
//          (MODE 'raw') or the daily log curve (MODE 'curve'). Vertex clamped to +-CLAMP days.
//          Falls back to the stage-1 peak when the fit is not concave or has too few points.
import { METHODS, offset, waves } from '../../lib.mjs';

export const KAPPA = 0.05, WIN = 196, FOLD = 2, HALF = 40, CLAMP = 25, MODE = 'curve', MINN = 8;

const median = (v) => { const s = [...v].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const tricube = (u) => (u >= 1 ? 0 : (1 - u * u * u) ** 3);

// Weighted least squares for z = a + b d + c d^2. Returns [a, b, c] or null.
function quadFit(d, z, w) {
  const S = [0, 0, 0, 0, 0], T = [0, 0, 0];
  for (let i = 0; i < d.length; i++) {
    let p = 1;
    for (let k = 0; k < 5; k++) { S[k] += w[i] * p; if (k < 3) T[k] += w[i] * z[i] * p; p *= d[i]; }
  }
  const A = [[S[0], S[1], S[2], T[0]], [S[1], S[2], S[3], T[1]], [S[2], S[3], S[4], T[2]]];
  for (let i = 0; i < 3; i++) {
    let piv = i;
    for (let r = i + 1; r < 3; r++) if (Math.abs(A[r][i]) > Math.abs(A[piv][i])) piv = r;
    [A[i], A[piv]] = [A[piv], A[i]];
    if (Math.abs(A[i][i]) < 1e-12) return null;
    for (let r = 0; r < 3; r++) if (r !== i) {
      const f = A[r][i] / A[i][i];
      for (let k = i; k < 4; k++) A[r][k] -= f * A[i][k];
    }
  }
  return A.map((r, i) => r[3] / r[i]);
}

// Robust quadratic: bisquare reweighting of residuals (4 rounds) on top of base weights.
function robustQuad(d, z, base) {
  let w = base.slice(), q = null;
  for (let it = 0; it < 4; it++) {
    q = quadFit(d, z, w);
    if (!q) return null;
    const res = z.map((v, i) => v - (q[0] + q[1] * d[i] + q[2] * d[i] * d[i]));
    const s = median(res.map(Math.abs)) / 0.6745 || 1e-6;
    w = res.map((r, i) => { const u = r / (4.685 * s); return Math.abs(u) >= 1 ? 0 : base[i] * (1 - u * u) ** 2; });
  }
  return q;
}

// Stage 2: local peak date near stage-1 peak p (a day number).
function refine(x, y, f, x0, c, p) {
  const d = [], z = [], base = [];
  if (MODE === 'raw') {
    for (let i = 0; i < x.length; i++) {
      const u = Math.abs(x[i] - p) / (HALF + 1);
      if (u < 1 && y[i] + c > 0) { d.push(x[i] - p); z.push(Math.log(y[i] + c)); base.push(tricube(u)); }
    }
  } else {
    for (let t = Math.max(x0, p - HALF); t <= Math.min(x0 + f.length - 1, p + HALF); t++) {
      const u = Math.abs(t - p) / (HALF + 1);
      d.push(t - p); z.push(Math.log(f[t - x0] + c)); base.push(tricube(u));
    }
  }
  if (d.length < MINN || !d.some((v) => v < -5) || !d.some((v) => v > 5)) return p;
  const q = robustQuad(d, z, base);
  if (!q || !(q[2] < 0)) return p;
  const v = Math.max(-CLAMP, Math.min(CLAMP, -q[1] / (2 * q[2])));
  return p + v;
}

export function detect(x, y) {
  const c = offset(y, KAPPA), x0 = x[0];
  const f = METHODS.logwin.fit(x, y, WIN, KAPPA);
  return waves(f, x0, FOLD).map((w) => {
    const p = MODE === 'mid' ? (w.on50 + w.off50) / 2 : refine(x, y, f, x0, c, w.peak), sh = p - w.peak;
    return { peak: p, on50: w.on50 + sh, off50: w.off50 + sh };
  }).sort((a, b) => a.peak - b.peak);
}






