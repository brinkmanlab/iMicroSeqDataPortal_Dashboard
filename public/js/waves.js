// Trend line and wave peaks as recommended by the wave characteristics analysis (/analysis): used by the beta graphs.
// Trend: LOESS (degree 2) on log values with a window in days, the same for every site, instead of a share of the points.
// Same maths as analysis/wave-characteristics/lib.mjs, which is not served: test/beta.test.js checks that they agree.
import { WAVE_WINDOW } from './config.js';

const DAY = 86400000;
const OFFSET = 0.003, FOLD = 2, MIN_HEIGHT = 0.1; // analysis settings for the trend and its waves
const CHECK_OFFSET = 0.1, CHECK_MIN_LAMBDA = 1e4; // and for the spline that checks each wave
const CHECK_DAYS = 42; // a wave is confirmed if the spline has one closer than this
export const EDGE_DAYS = 28; // no peak dates this close to either end of the data...
const MAX_GAP = 21; // ...or to a gap between samples longer than this

const dayNo = (d) => Date.parse(d) / DAY;
const isoDay = (n) => new Date(n * DAY).toISOString().slice(0, 10);

function quantile(a, p) {
  const s = [...a].sort((u, v) => u - v), i = (s.length - 1) * p, lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
}

// f fitted on log(y + c), then back to the original scale. c is relative to the series, so units don't matter.
function onLog(y, share, f) {
  const c = Math.max(share * quantile(y, 0.95), 1e-9 * Math.max(...y), 1e-12);
  return Float64Array.from(f(y.map((v) => Math.log(Math.max(0, v) + c))), (z) => Math.max(0, Math.exp(Math.min(z, 700)) - c));
}

// ─── LOESS, window in days ───────────────────────────────────────────────────

// Fitted values at each of xs. Where the window holds under 4 points it widens to the 4 nearest.
function loessDays(x, z, xs, window) {
  return xs.map((x0) => {
    const near = []; // distances of the 4 nearest points
    for (const v of x) {
      const d = Math.abs(v - x0);
      if (near.length === 4 && d >= near[3]) continue;
      near.push(d);
      near.sort((a, b) => a - b);
      if (near.length > 4) near.pop();
    }
    const half = Math.max(window / 2, near[near.length - 1] * (1 + 1e-9));
    let s0 = 0, s1 = 0, s2 = 0, s3 = 0, s4 = 0, t0 = 0, t1 = 0, t2 = 0, used = 0;
    for (let j = 0; j < x.length; j++) {
      const t = x[j] - x0, u = Math.abs(t) / half;
      if (u >= 1) continue;
      const w = (1 - u ** 3) ** 3, wt = w * t, wt2 = wt * t;
      used++;
      s0 += w; s1 += wt; s2 += wt2; s3 += wt2 * t; s4 += wt2 * t * t;
      t0 += w * z[j]; t1 += wt * z[j]; t2 += wt2 * z[j];
    }
    const a = s2 * s4 - s3 * s3, b = s2 * s3 - s1 * s4, c = s1 * s3 - s2 * s2;
    const det = s0 * a + s1 * b + s2 * c;
    if (used < 3 || !(Math.abs(det) > 1e-12 * Math.abs(s0 * a))) return t0 / s0; // no unique curve: weighted mean
    return (a * t0 + b * t1 + c * t2) / det;
  });
}

// Trend values of the series (x: day numbers, ascending; y: values) at the days xs.
export const trendAt = (x, y, xs, window = WAVE_WINDOW) => onLog(y, OFFSET, (z) => loessDays(x, z, xs, window));

// Window typed by the viewer -> whole days within [min, max], or null (not a number).
export function parseWindow(v, min, max) {
  const n = v == null || String(v).trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : null;
}

// rows: the part of series on screen -> rows with valueSmooth. Always fitted on the whole series, so the line
// doesn't change with the dates chosen. Under 3 dates: no curve, the values themselves.
export function windowTrend(rows, series, window = WAVE_WINDOW) {
  if (!rows.length) return [];
  const fit = series.length < 3 ? rows.map((r) => r.value)
    : trendAt(series.map((r) => dayNo(r.date)), series.map((r) => r.value), rows.map((r) => dayNo(r.date)), window);
  return rows.map((r, i) => ({ ...r, valueSmooth: fit[i], lineType: 'Trend' }));
}

// ─── Waves ───────────────────────────────────────────────────────────────────

// Peaks of a daily curve f: at least 2-fold above the troughs on both sides and 10% of the highest point -> [index].
function peaksOf(f) {
  const n = f.length;
  const top = f.reduce((a, b) => Math.max(a, b), 0);
  const eps = 0.01 * top; // keeps folds finite where the curve touches 0
  const out = [];
  for (let i = 1; top > 0 && i < n - 1;) {
    let j = i;
    while (j + 1 < n && f[j + 1] === f[i]) j++;
    if (f[i] > f[i - 1] && j < n - 1 && f[i] > f[j + 1] && f[i] >= MIN_HEIGHT * top) {
      let lo = f[i], hi = f[i];
      for (let k = i - 1; k >= 0 && f[k] <= f[i]; k--) lo = Math.min(lo, f[k]);
      for (let k = j + 1; k < n && f[k] <= f[i]; k++) hi = Math.min(hi, f[k]);
      if (f[i] + eps >= FOLD * (Math.max(lo, hi) + eps)) out.push((i + j) >> 1);
    }
    i = j + 1;
  }
  return out;
}

// Enough samples around day d to date a peak?
function covered(x, d) {
  if (d - x[0] < EDGE_DAYS || x[x.length - 1] - d < EDGE_DAYS) return false;
  return !x.some((t, i) => i && t - x[i - 1] > MAX_GAP && t > d - EDGE_DAYS && x[i - 1] < d + EDGE_DAYS);
}

// Wave peaks of a series (rows sorted by date) -> [{ date, height, sure }]. sure: the penalized spline has the wave too.
export function wavePeaks(series, window = WAVE_WINDOW) {
  if (series.length < 4) return [];
  const x = series.map((r) => dayNo(r.date)), y = series.map((r) => r.value);
  const days = Array.from({ length: x[x.length - 1] - x[0] + 1 }, (_, i) => x[0] + i);
  const f = trendAt(x, y, days, window);
  const found = peaksOf(f).filter((i) => covered(x, days[i]));
  if (!found.length) return [];
  const check = peaksOf(splineCheck(x, y));
  return found.map((i) => ({ date: isoDay(days[i]), height: f[i], sure: check.some((k) => Math.abs(k - i) < CHECK_DAYS) }));
}

// ─── The check: penalized spline (Whittaker smoother), penalty chosen per series by REML ─────────────────

// Daily curve minimising sum w (z - f)^2 + lambda x sum (second differences of f)^2. x: days from 0; m: number of days.
function whittaker(x, z, w, m, lambda) {
  const a0 = new Float64Array(m), a1 = new Float64Array(m), a2 = new Float64Array(m), b = new Float64Array(m);
  let zwz = 0;
  x.forEach((k, i) => { a0[k] += w[i]; b[k] += w[i] * z[i]; zwz += w[i] * z[i] * z[i]; });
  for (let i = 0; i + 2 < m; i++) {
    a0[i] += lambda; a0[i + 1] += 4 * lambda; a0[i + 2] += lambda;
    a1[i] -= 2 * lambda; a1[i + 1] -= 2 * lambda; a2[i] += lambda;
  }
  const l0 = new Float64Array(m), l1 = new Float64Array(m), l2 = new Float64Array(m), f = new Float64Array(m);
  let logdet = 0, q = 0;
  for (let i = 0; i < m; i++) {
    if (i >= 2) l2[i] = a2[i - 2] / l0[i - 2];
    if (i >= 1) l1[i] = (a1[i - 1] - (i >= 2 ? l2[i] * l1[i - 1] : 0)) / l0[i - 1];
    l0[i] = Math.sqrt(Math.max(a0[i] - l1[i] * l1[i] - l2[i] * l2[i], 1e-14 * a0[i]));
    logdet += 2 * Math.log(l0[i]);
    f[i] = (b[i] - (i >= 1 ? l1[i] * f[i - 1] : 0) - (i >= 2 ? l2[i] * f[i - 2] : 0)) / l0[i];
    q += f[i] * f[i];
  }
  for (let i = m - 1; i >= 0; i--) f[i] = (f[i] - (i + 1 < m ? l1[i + 1] * f[i + 1] : 0) - (i + 2 < m ? l2[i + 2] * f[i + 2] : 0)) / l0[i];
  const n = x.length, s2 = Math.max((zwz - q) / (n - 2), 1e-12);
  return { f, s2, reml: logdet - (m - 2) * Math.log(lambda) + (n - 2) * Math.log(s2) };
}

// Penalty by REML (grid, then golden section); outliers count less (Student-t weights, 3 rounds).
export function splineCheck(days, y) {
  const x = days.map((d) => d - days[0]), m = x[x.length - 1] + 1;
  return onLog(y, CHECK_OFFSET, (z) => {
    let w = z.map(() => 1), best;
    for (let round = 0; round < 3; round++) {
      const at = (l) => whittaker(x, z, w, m, 10 ** l).reml;
      let bl = 1, bv = Infinity;
      for (let l = 1; l <= 7.5; l += 0.5) { const v = at(l); if (v < bv) { bv = v; bl = l; } }
      let a = bl - 0.5, d = bl + 0.5;
      for (let k = 0; k < 8; k++) { const p = d - 0.618 * (d - a), q = a + 0.618 * (d - a); if (at(p) < at(q)) d = q; else a = p; }
      best = whittaker(x, z, w, m, Math.max(CHECK_MIN_LAMBDA, 10 ** ((a + d) / 2)));
      w = z.map((v, i) => 5 / (4 + (v - best.f[x[i]]) ** 2 / best.s2));
    }
    return best.f;
  });
}
