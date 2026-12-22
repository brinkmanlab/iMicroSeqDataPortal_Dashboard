// Beta graphs: the trend and wave peaks served to the browser (public/js/waves.js) are the ones the analysis tested.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { METHODS, waves, covered, daily } from '../analysis/wave-characteristics/lib.mjs';
import { rng, gauss } from '../analysis/loess-span/lib.mjs';
import { trendAt, windowTrend, wavePeaks, splineCheck, parseWindow } from '../public/js/waves.js';
import { viralSpec, betaSpec, withTrend } from '../public/js/viral.js';
import { scaleToPeak, compareSpec, addPeaks } from '../public/js/compare.js';
import { WAVE_WINDOW } from '../public/js/config.js';

const R = JSON.parse(readFileSync(join(import.meta.dirname, '..', 'public', 'analysis', 'wave-characteristics', 'results.json'), 'utf8'));
const method = (id) => R.methods.find((m) => m.id === id);
const DAY = 86400000, START = 19000;
const iso = (n) => new Date(n * DAY).toISOString().slice(0, 10);
const bump = (t) => 0.02 + Math.exp(-0.5 * ((t - 150) / 20) ** 2) + 0.6 * Math.exp(-0.5 * ((t - 350) / 25) ** 2);

// Noisy series of different sampling: weekly, twice a week with gaps, sparse, and one with zeros.
function series(seed, step, { gap = null, zeros = false } = {}) {
  const r = rng(seed), x = [];
  for (let t = 0; t <= 500; t += step + Math.floor(r() * 2)) if (!gap || t < gap[0] || t > gap[1]) x.push(START + t);
  return { x, y: x.map((d) => (zeros && r() < 0.2 ? 0 : 1000 * bump(d - START) * Math.exp(0.5 * gauss(r)))) };
}
const CASES = [series(1, 7), series(2, 3, { gap: [200, 260] }), series(3, 30), series(4, 5, { zeros: true })];
const near = (a, b) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) <= 1e-6 * (Math.abs(b[i]) + 1e-6), `${i}: ${v} ${b[i]}`));

test('trend: same window, and same values, as the LOESS the analysis recommends', () => {
  const m = method(R.bestLoess);
  assert.deepEqual([m.id, m.setting, m.P], ['logwin', WAVE_WINDOW, 2]);
  for (const { x, y } of CASES) near(trendAt(x, y, daily(x[0], x.at(-1))), METHODS.logwin.fit(x, y, m.setting, m.kappa));
});

test('spline check: same values as the REML spline of the analysis', () => {
  const m = method('reml');
  for (const { x, y } of CASES) near(splineCheck(x, y), METHODS.reml.fit(x, y, m.setting, m.kappa));
});

test('wavePeaks: same waves as the analysis, without those near the ends or gaps, and confirmed by the spline', () => {
  for (const { x, y } of CASES) {
    const want = waves(trendAt(x, y, daily(x[0], x.at(-1))), x[0]).map((w) => w.peak).filter(covered(x));
    assert.deepEqual(wavePeaks(x.map((d, i) => ({ date: iso(d), value: y[i] }))).map((p) => p.date), want.map(iso));
  }
  const { x, y } = CASES[0];
  const p = wavePeaks(x.map((d, i) => ({ date: iso(d), value: y[i] })));
  assert.equal(p.length, 2);
  assert.ok(p.every((w) => w.sure));
  assert.deepEqual(wavePeaks([]), []);
  assert.deepEqual(wavePeaks([1, 2, 3, 4, 5].map((v) => ({ date: iso(START + 7 * v), value: 0 }))), []);
});

test('windowTrend: the dates on screen do not change the line; short and negative series do not break it', () => {
  const s = CASES[0].x.map((d, i) => ({ date: iso(d), value: CASES[0].y[i] }));
  const all = windowTrend(s, s);
  assert.deepEqual(windowTrend(s.slice(20, 40), s), all.slice(20, 40));
  assert.deepEqual(windowTrend(s.slice(0, 2), s.slice(0, 2)).map((r) => r.valueSmooth), s.slice(0, 2).map((r) => r.value));
  assert.deepEqual(windowTrend([], []), []);
  assert.ok(windowTrend([-1, 2, 3, 0, 4].map((value, i) => ({ date: iso(START + i), value })), [-1, 2, 3, 0, 4].map((value, i) => ({ date: iso(START + i), value }))).every((r) => r.valueSmooth >= 0));
});

test('parseWindow: whole days within the limits, null when not a number', () => {
  assert.deepEqual([parseWindow('100.4', 28, 365), parseWindow('5', 28, 365), parseWindow('999', 28, 365), parseWindow('', 28, 365), parseWindow('x', 28, 365)], [100, 28, 365, null, null]);
});

test('beta specs: extra layers go under the hover layer; scaling to the peak uses the trend given', () => {
  const s = CASES[0].x.map((d, i) => ({ date: iso(d), value: CASES[0].y[i], n: 1 }));
  const old = withTrend(s);
  const rows = windowTrend(s, s).map((r, i) => ({ ...r, valueOld: old[i].valueSmooth }));
  const make = () => viralSpec(rows, { unit: 'u', yTitle: 'u', single: true });
  const plain = make().layer.length;
  const spec = betaSpec(make(), { peaks: [{ date: s[20].date, height: 1, sure: true, text: '' }], recent: { from: s[60].date, to: s[64].date }, old: true });
  assert.equal(spec.layer.length, plain + 5);
  assert.equal(spec.layer.at(-1).params[0].name, 'hover');
  assert.equal(betaSpec(make(), { peaks: [], recent: null, old: false }).layer.length, plain);

  const { rows: scaled } = scaleToPeak(s, { from: s[0].date, to: s.at(-1).date, trend: (v, all) => windowTrend(v, all) });
  assert.ok(Math.abs(Math.max(...scaled.map((r) => r.trend)) - 100) < 1e-9);
  const cs = compareSpec(scaled.map((r) => ({ ...r, site: 'A' })), { sites: ['A'] });
  const n = cs.layer.length;
  assert.equal(addPeaks(cs, [{ site: 'A', date: s[20].date, value: 100, sure: false }]).layer.length, n + 1);
  assert.equal(cs.layer.at(-1).params[0].name, 'hover');
});
