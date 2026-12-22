// Simulated series with known waves, at the real sites' sampling dates (rules: PLAN.md).
import { quantile, gauss } from '../loess-span/lib.mjs';
import { REGION, VIRUS, day } from '../loess-span/peaks.mjs';
import { diffSd } from './lib.mjs';

const SARS = 'SARS-CoV-2';

// Share of a series' values at or below its floor: 0, or a value repeated on at least 5% of dates (a detection limit).
export function floorShare(y) {
  const n = new Map();
  for (const v of y) n.set(v, (n.get(v) || 0) + 1);
  let mode = 0, k = 0;
  for (const [v, c] of n) if (c > k) { k = c; mode = v; }
  const low = y.filter((v) => v < mode).length / y.length;
  const floor = k / y.length >= 0.05 && low < 0.4 ? mode : 0;
  return { floor, share: y.filter((v) => v <= floor).length / y.length };
}

export function siteNoise(s) {
  const { floor, share } = floorShare(s.y);
  const sd = diffSd(s.x, s.y.map((v) => Math.log(Math.max(v, 1e-12))), (i) => s.y[i] > floor);
  return { sigma: Math.min(1.2, Math.max(0.2, sd ?? 0.6)), share };
}

// S1: asymmetric waves, exponential growth then decline, a second hump in 25%.
export function waveCurve(virus, a, b, r) {
  const sars = virus === SARS, w = [], ln2 = Math.LN2;
  const u = (p, q) => p + (q - p) * r();
  for (let c = a - u(0, sars ? 200 : 365); c < b + 100; c += sars ? u(90, 210) : u(335, 395)) {
    const h = Math.exp(0.6 * gauss(r)), g = [ln2 / u(7, 21), ln2 / u(10, 35)];
    w.push({ c, h, g });
    if (r() < 0.25) w.push({ c: c + (r() < 0.5 ? -1 : 1) * u(25, 50), h: h * u(0.4, 0.9), g });
  }
  const base = sars ? u(0.05, 0.2) : 0.005;
  return (t) => {
    let v = base;
    for (const { c, h, g: [up, down] } of w) v += (h * (up + down)) / (down * Math.exp(Math.min(500, -up * (t - c))) + up * Math.exp(Math.min(500, down * (t - c))));
    return v;
  };
}

// S2: weekly % positive by geography and virus -> daily curves (3-week pooled, log-linear between weeks).
export function clinicalCurves(rows) {
  const by = new Map();
  for (const r of rows) {
    if (!Number.isFinite(r.tests) || !Number.isFinite(r.det)) continue;
    const k = `${r.province}|${r.virus}`;
    if (!by.has(k)) by.set(k, []);
    by.get(k).push({ d: day(r.date) - 3, t: r.tests, n: r.det });
  }
  const out = new Map();
  for (const [k, w] of by) {
    w.sort((p, q) => p.d - q.d);
    const tests = quantile(w.map((v) => v.t), 0.5);
    if (w.length < 100 || tests < 200) continue; // sparse testing: the curve itself would be noise
    const p = w.map((v, i) => {
      let T = 0, N = 0;
      for (const q of w.slice(Math.max(0, i - 1), i + 2)) { T += q.t; N += q.n; }
      return Math.log((100 * N) / T + 0.05);
    });
    out.set(k, { from: w[0].d, to: w[w.length - 1].d, at: (t) => {
      let i = Math.min(w.length - 2, Math.max(0, Math.floor((t - w[0].d) / 7)));
      while (i > 0 && w[i].d > t) i--;
      while (i < w.length - 2 && w[i + 1].d <= t) i++;
      return Math.exp(p[i] + ((p[i + 1] - p[i]) * (t - w[i].d)) / (w[i + 1].d - w[i].d));
    } });
  }
  return out;
}
export const curveFor = (curves, s) => curves.get(`${s.province}|${VIRUS[s.organism]}`) || curves.get(`${REGION[s.province]}|${VIRUS[s.organism]}`);

// True curve -> observed values: 75% of the noise variance independent, 25% with a 14-day correlation time, 3% outliers,
// and the lowest `share` of values replaced by a constant (non-detects).
export function observe(x, truth, { sigma, share }, r) {
  let e = gauss(r);
  const y = x.map((t, i) => {
    if (i) { const rho = Math.exp(-(t - x[i - 1]) / 14); e = rho * e + Math.sqrt(1 - rho * rho) * gauss(r); }
    let v = truth(t) * Math.exp(sigma * (Math.sqrt(0.75) * gauss(r) + 0.5 * e));
    if (r() < 0.03) v *= Math.exp((r() < 0.5 ? -1 : 1) * (1 + Math.abs(gauss(r))));
    return v;
  });
  if (share > 0.02) { const lod = quantile(y, Math.min(0.9, share)); return y.map((v) => (v <= lod ? lod / 2 : v)); }
  return y;
}

// One simulated data set for series s, or null when the set does not apply. pmmov: the site's own PMMoV series.
export function simulate(set, s, { curves, pmmov, noise }, r) {
  const virus = VIRUS[s.organism], a = s.x[0], b = s.x[s.x.length - 1];
  if (set === 'S1') { const truth = waveCurve(virus, a, b, r); return { x: s.x, y: observe(s.x, truth, noise, r), truth }; }
  if (set === 'S2') {
    const c = curveFor(curves, s);
    if (!c) return null;
    const shift = Math.round(60 * r() - 30);
    const x = s.x.filter((t) => t - shift >= c.from && t - shift <= c.to);
    if (x.length < 60 || x[x.length - 1] - x[0] < 365) return null;
    const truth = (t) => c.at(t - shift);
    return { x, y: observe(x, truth, noise, r), truth };
  }
  if (!pmmov || virus !== SARS) return null;
  const truth = waveCurve(virus, pmmov.x[0], pmmov.x[pmmov.x.length - 1], r), m = quantile(pmmov.y, 0.5);
  return { x: pmmov.x, y: pmmov.y.map((v, i) => (v / m) * truth(pmmov.x[i])), truth };
}
