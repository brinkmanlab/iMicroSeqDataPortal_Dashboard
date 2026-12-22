import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { loessPredict, robustLoessPredict, blockFolds, oneSe, cvScore, rng } from '../analysis/loess-span/lib.mjs';
import { loess } from '../public/js/viral.js';
import { pick } from '../public/js/analysis.js';
import {
  zoneRanges, rangeText, spansText, lengthBins, seriesDays, seriesNames, seriesKey, siteSentence, median, pct, signed,
  clinicalRows, bestWindow, clinicalSentence, leadText, days, REFERENCES, viewSentence,
} from '../public/js/analysis-loess-span.js';
import { views, clusterBoot } from '../analysis/loess-span/run-window.mjs';
import { covers, peaksFor, seasonDays, peakDay, score, day, iso, parseRvd, seasonOf, clinicalPeaks, RVD_FILES, steadiness, closeGroup, NO_PEAK } from '../analysis/loess-span/peaks.mjs';

const ROOT = join(import.meta.dirname, '..');

// Sorted unique day numbers with uneven gaps, and noisy wave values.
function fakeSeries(n, seed) {
  const r = rng(seed);
  const x = [];
  for (let d = 0; x.length < n; d += 1 + Math.floor(r() * 9)) x.push(d);
  const y = x.map((d) => 100 + 80 * Math.sin(d / 40) + 30 * r());
  return { x, y };
}

test('loessPredict matches the dashboard loess() wherever each local fit has enough points (trend clamped at 0, as withTrend)', () => {
  for (const [n, span, seed] of [[60, 0.2, 1], [120, 0.1, 2], [45, 0.5, 3], [200, 0.05, 4], [80, 1, 5]]) {
    const { x, y } = fakeSeries(n, seed);
    const mine = loessPredict(x, y, x, { span }).fit;
    const theirs = loess(x, y, span).map((v) => Math.max(0, v));
    mine.forEach((v, i) => assert.ok(Math.abs(v - theirs[i]) <= 1e-6 * Math.max(1, Math.abs(theirs[i])), `n ${n} span ${span} at ${i}: ${v} vs ${theirs[i]}`));
  }
});

test('loessPredict: a date between two equally distant neighbours with all weights 0 gets their mean, not NaN', () => {
  const x = [0, 2, 4, 6, 8], y = [1, 3, 5, 7, 9];
  // Degree 1, 2 points per fit: at day 1 both neighbours sit exactly at the bandwidth (weight 0).
  assert.deepEqual([...loessPredict(x, y, [1], { span: 0.2, degree: 1 }).fit], [2]);
});

test('robustLoessPredict: finite at the smallest span (fits through the points leave nothing to down-weight)', () => {
  const { x, y } = fakeSeries(40, 7);
  const tr = x.filter((_, i) => i % 3), te = x.filter((_, i) => !(i % 3));
  const fit = robustLoessPredict(tr, y.filter((_, i) => i % 3), te, { span: 0.05 }).fit;
  assert.ok(fit.every(Number.isFinite));
});

test('blockFolds: 14-day blocks dealt to folds in turn, wrapping after k', () => {
  const x = Array.from({ length: 300 }, (_, i) => i + 5);
  const f = blockFolds(x, { block: 14, k: 10 });
  assert.equal(f[0], 0);
  assert.equal(f[13], 0);
  assert.equal(f[14], 1);
  assert.equal(f[139], 9);
  assert.equal(f[140], 0); // block 10 -> fold 0
});

test('cvScore: a perfect predictor scores 0, with one error value per fold', () => {
  const x = Array.from({ length: 100 }, (_, i) => i), y = x.map((v) => 2 * v + 1);
  const s = cvScore(x, y, blockFolds(x), (a, b, c) => c.map((v) => 2 * v + 1));
  assert.equal(s.mse, 0);
  assert.equal(s.se, 0);
});

test('oneSe: best setting and every setting within one standard error of it', () => {
  const z = oneSe([{ value: 0.1, mse: 12, se: 1 }, { value: 0.2, mse: 10, se: 1.5 }, { value: 0.3, mse: 11.5, se: 1 }, { value: 0.4, mse: 11.6, se: 1 }]);
  assert.equal(z.best, 0.2);
  assert.deepEqual(z.zone, [0.2, 0.3]);
  assert.deepEqual([...z.inZone], [0.2, 0.3]);
  // The zone's ends, even when a span inside them is out.
  assert.deepEqual(oneSe([{ value: 1, mse: 1, se: 0.5 }, { value: 2, mse: 3, se: 0 }, { value: 3, mse: 1.2, se: 0 }]).zone, [1, 3]);
});

test('zoneRanges, rangeText, spansText: runs of neighbouring spans in words', () => {
  const spans = [0.05, 0.1, 0.15, 0.2, 0.25, 0.3];
  assert.deepEqual(zoneRanges(spans, [0, 1, 1, 0, 1, 0]), [[0.1, 0.15], [0.25, 0.25]]);
  assert.deepEqual(zoneRanges(spans, [1, 1, 1, 1, 1, 1]), [[0.05, 0.3]]);
  assert.deepEqual(zoneRanges(spans, [0, 0, 0, 0, 0, 0]), []);
  assert.equal(rangeText([[0.1, 0.15], [0.25, 0.25]]), '0.1 to 0.15 and 0.25');
  assert.equal(spansText([[0.05, 0.05]]), 'span 0.05');
  assert.equal(spansText([[0.1, 0.25]]), 'spans 0.1 to 0.25');
});

const S = (o) => ({ kind: 'site', id: 'a', label: 'A', province: 'P', organism: 'Flu', gene: '(blank)', unit: 'C/ml', dates: 100, first: '2024-01-01', last: '2024-12-31', best: 0.2, bestWindow: 140, ...o });

test('lengthBins: median best span and window per kind and length bin', () => {
  assert.equal(seriesDays(S({})), 365);
  const rows = lengthBins([
    S({ last: '2024-06-01', best: 0.4, bestWindow: 100 }), S({ last: '2024-07-01', best: 0.2, bestWindow: 120 }),
    S({ first: '2020-01-01', best: 0.05, bestWindow: 140 }), S({ kind: 'combined', first: '2023-01-02', best: 0.1, bestWindow: 84 }),
  ]);
  assert.deepEqual(rows, [
    { bin: 'Under 1 year', kind: 'Single site', series: 2, span: 0.30000000000000004, window: 110 },
    { bin: '1 to 2 years', kind: 'Combined (city or province)', series: 1, span: 0.1, window: 84 },
    { bin: '3 years or more', kind: 'Single site', series: 1, span: 0.05, window: 140 },
  ]);
});

test('seriesNames: gene and unit only when needed to tell series apart; keys are stable', () => {
  const list = [S({}), S({ organism: 'RSV' }), S({ gene: 'N1' }), S({ gene: 'N1', unit: 'C/L' })];
  assert.deepEqual(seriesNames(list), ['A (gene not provided)', 'A', 'A (N1, C/ml)', 'A (N1, C/L)']);
  assert.equal(seriesKey(list[2]), 'site|a|Flu|N1|C/ml');
});

test('siteSentence: says whether the default is in the zone, and warns when the smallest spans use too few points', () => {
  const spans = [0.05, 0.1, 0.2, 0.3];
  const inZ = siteSentence(S({ best: 0.1, inZone: [0, 1, 1, 0] }), spans, { site: 0.2, combined: 0.1 });
  assert.match(inZ, /^This series has 100 sampling dates/);
  assert.match(inZ, /spans 0.1 to 0.2 were within 1 SE of the minimum/);
  assert.match(inZ, /single-site default \(0.2\) lies within this range/);
  assert.doesNotMatch(inZ, /unstable/); // 100 dates: 0.05 -> 5 points
  const out = siteSentence(S({ kind: 'combined', best: 0.3, inZone: [0, 0, 0, 1], dates: 60 }), spans, { site: 0.2, combined: 0.1 });
  assert.match(out, /no other span came within 1 SE of it/);
  assert.match(out, /combined-series default \(0.1\) lies outside/);
  assert.match(out, /At span 0.05, each point of the trend is fitted to only 3 samples/);
});

test('median, pct, signed', () => {
  assert.equal(median([3, 1, 2, NaN]), 2);
  assert.equal(median([]), null);
  assert.equal(pct(0.728), '72.8%');
  assert.equal(pct(0.5, 0), '50%');
  assert.equal(signed(0.07), '+7%');
  assert.equal(signed(-0.047), '−4.7%');
});

test('analysis page: pick the asked analysis, else the first; ids must be safe module names', () => {
  const list = [{ id: 'loess-span' }, { id: 'other' }, { id: '../x' }];
  assert.equal(pick(list, 'other').id, 'other');
  assert.equal(pick(list, 'nope').id, 'loess-span');
  assert.equal(pick(list, '../x').id, 'loess-span');
  assert.equal(pick([], 'x'), null);
});

test('analysis page: every analysis listed has its page module and results file', () => {
  const list = JSON.parse(readFileSync(join(ROOT, 'public/analysis/index.json'), 'utf8'));
  assert.ok(list.length);
  for (const a of list) {
    assert.ok(existsSync(join(ROOT, `public/js/analysis-${a.id}.js`)), a.id);
    const r = JSON.parse(readFileSync(join(ROOT, `public/analysis/${a.id}/results.json`), 'utf8'));
    assert.equal(r.dataAsOf, a.dataAsOf);
    assert.ok(a.title && a.summary && a.ranAt);
  }
  // The span page reads one in-zone flag and one error per span for every series.
  const r = JSON.parse(readFileSync(join(ROOT, 'public/analysis/loess-span/results.json'), 'utf8'));
  for (const s of r.series) assert.ok(s.inZone.length === r.settings.spans.length && s.rel.length === r.settings.spans.length);
});

// ─── Checked against clinical peaks ───────────────────────────────────────────

test('peaks: day and iso round-trip, seasons run late August to late August', () => {
  assert.equal(iso(day('2025-02-12')), '2025-02-12');
  const [a, b] = seasonDays('2024-25');
  assert.equal(iso(a), '2024-08-27');
  assert.equal(iso(b), '2025-08-26');
});

test('peaks: own province first, region only when the province has none for that virus', () => {
  const P = [{ geo: 'Alberta', virus: 'SARS-CoV-2' }, { geo: 'Prairies', virus: 'SARS-CoV-2' }, { geo: 'Prairies', virus: 'RSV' }, { geo: 'Ontario', virus: 'RSV' }];
  assert.deepEqual(peaksFor(P, 'Alberta', 'SARS-CoV-2').map((p) => p.geo), ['Alberta']);
  assert.deepEqual(peaksFor(P, 'Alberta', 'RSV').map((p) => p.geo), ['Prairies']);
  assert.deepEqual(peaksFor(P, 'Ontario', 'Influenza A'), []);
  assert.deepEqual(peaksFor(P, 'Quebec', 'RSV'), []); // no region outside the Prairies, Atlantic and Yukon
});

test('peaks: coverage needs a date in every week either side', () => {
  const weekly = Array.from({ length: 20 }, (_, i) => 7 * i);
  assert.equal(covers(weekly, 70), true);
  assert.equal(covers(weekly.filter((d) => d !== 49), 70), false);
  assert.equal(covers(weekly, 14), false); // not 6 weeks of data before
});

test('peaks: peakDay finds a clear peak and flags a curve with none in the window', () => {
  const x = Array.from({ length: 60 }, (_, i) => 7 * i);
  const y = x.map((d) => 100 * Math.exp(-(((d - 210) / 40) ** 2)));
  const p = peakDay(x, y, 150, 270, { span: 0.2 });
  assert.ok(Math.abs(p.day - 210) <= 3, `peak at ${p.day}`);
  assert.equal(p.edge, false);
  assert.equal(peakDay(x, y, 280, 350, { span: 0.2 }).edge, true);
  assert.equal(peakDay(x, y, 500, 600, { span: 0.2 }), null); // window past the data
});

test('peaks: score gives median, absolute median, share near, spread and an interval', () => {
  const s = score([-10, 0, 20], [[-10, 0], [20]], rng(1));
  assert.equal(s.medianOffset, 0);
  assert.equal(s.medianAbs, 10);
  assert.equal(s.near, 2 / 3);
  assert.equal(s.spread, 10);
  assert.ok(s.medianAbsCi[0] <= s.medianAbs && s.medianAbs <= s.medianAbsCi[1]);
  assert.equal(score([5], [[5]], rng(1)).medianAbsCi, undefined); // one series: no interval
});

test('clinical page helpers: rows, steadiest window, sentence and lead text', () => {
  const row = (type, value, consistency, medianOffset = 0) => ({ type, value, consistency, medianOffset, medianAbs: 3, shifted: [3, 4, 5, 6], near: 0.5, edge: 0.25, pairs: 4, consistencyCi: [1, 9] });
  const byLead = [0, -7, -14, -21].map((lead, k) => ({ lead, best: 0.1, group: k < 2 ? [0.1, 0.2] : [0.1], currentIn: k < 2 }));
  const r = { kind: 'site', virus: 'RSV', pairs: 4, series: 2, steadiest: 0.1, steadyGroup: [0.1, 0.2], currentSteady: true, byLead,
    rows: [row('span', 0.1, 5), row('span', 0.2, 8, -12), row('span', 0.6, null), row('window', 28, 9), row('window', 56, 7), row('window', 365, null)] };
  const P = { results: [r, { ...r, virus: 'All' }] };
  const rows = clinicalRows(P, 'site', 0.5);
  assert.deepEqual(rows.map((x) => x.span), [0.1, 0.2]);
  assert.equal(rows[1].lead14, 5);
  assert.equal(bestWindow(r).value, 56); // a window with no peak (null) never wins
  const s = clinicalSentence(r, 0.2, [0.1, 0.2, 0.6]);
  assert.match(s, /^RSV \(n = 4 season peaks, 2 series\)\. Most consistent interval: spans 0\.1 to 0\.2; the default, 0\.2, is in this group\./);
  assert.match(s, /MAD 8 d \(95% CI 1–9\), median interval −12 d, no nearby peak in 25% of pairs/);
  assert.match(s, /fixed window: 56 d \(MAD 7 d\)/);
  const out = clinicalSentence({ ...r, currentSteady: false, steadyGroup: [0.1] }, 0.6, [0.1, 0.2, 0.6]);
  assert.match(out, /span 0\.1; the default, 0\.6, is outside this group\. At 0\.6, the trend had no peak close enough to the clinical peak in 25% of pairs/);
  assert.equal(leadText(r), 'Equivalent at 0, 7 d only');
  assert.equal(leadText({ ...r, byLead: byLead.map((g) => ({ ...g, currentIn: true })) }), 'Equivalent at all assumed leads');
  assert.equal(leadText({ ...r, byLead: byLead.map((g) => ({ ...g, currentIn: false })) }), 'Not equivalent at any assumed lead');
  assert.equal(days(-3), '−3');
  assert.equal(REFERENCES.length > 0 && REFERENCES.every((x) => !/https?:/.test(x)), true); // no links: no domain names in code
});

test('peaks: steadiness ignores a constant lead, and a missing peak counts against it', () => {
  const o = (off, edge = false) => ({ off, edge });
  assert.equal(steadiness([o(-20), o(-20), o(-20)]), 0);
  assert.equal(steadiness([o(-20), o(-10), o(0)]), 10);
  assert.equal(steadiness([o(5), o(42, true), o(42, true)]), NO_PEAK); // no peak in most pairs
  assert.equal(steadiness([o(5), o(5), o(42, true)]), 0);
  const g = closeGroup([{ value: 0.1, s: 5, ci: [3, 8] }, { value: 0.2, s: 7 }, { value: 0.3, s: 9 }, { value: 0.4, s: null }], (x) => x.s, (x) => x.ci);
  assert.deepEqual(g, { best: 0.1, group: [0.1, 0.2] });
});

test('clinical peaks: parsing, seasons, and a rebuild from the saved PHAC files matches clinical-peaks.json', () => {
  assert.equal(seasonOf('2024-08-24'), '2023-24');
  assert.equal(seasonOf('2024-08-31'), '2024-25');
  const rows = parseRvd('region,province,week,weekorder,year,date,virus,tests,detections,percentpositive\nA,B,1,1,2024,2024-01-06,RSV,N/A,N/A,N/A\n');
  assert.equal(rows[0].province, 'B');
  assert.ok(Number.isNaN(rows[0].tests));
  const dir = join(ROOT, 'analysis/loess-span/reference');
  const ref = JSON.parse(readFileSync(join(dir, 'clinical-peaks.json'), 'utf8'));
  const all = RVD_FILES.flatMap((f) => parseRvd(readFileSync(join(dir, f), 'utf8')));
  assert.deepEqual(clinicalPeaks(all), ref.peaks);
});

test('clinical-peaks.json and peaks.json are well formed and consistent', () => {
  const ref = JSON.parse(readFileSync(join(ROOT, 'analysis/loess-span/reference/clinical-peaks.json'), 'utf8'));
  assert.ok(ref.peaks.every((p) => p.length === ref.fields.length));
  const f = join(ROOT, 'public/analysis/loess-span/peaks.json');
  if (!existsSync(f)) return;
  const P = JSON.parse(readFileSync(f, 'utf8'));
  for (const r of P.results) {
    assert.ok(r.bestGroup.includes(r.best));
    assert.ok(r.steadiest == null || r.steadyGroup.includes(r.steadiest));
    assert.equal(r.currentSteady, r.steadyGroup.includes(P.current[r.kind]));
    assert.equal(r.currentInBest, r.bestGroup.includes(P.current[r.kind]));
  }
});

test('12-month views: non-overlapping 365-day windows from the last date back, short ones dropped', () => {
  const x = Array.from({ length: 100 }, (_, i) => i * 10); // 0..990 every 10 days
  const v = views(x, x.map(() => 1), { minDates: 30, minNonzero: 10 });
  assert.deepEqual(v, [{ lo: 63, hi: 99 }, { lo: 26, hi: 62 }]); // (625, 990] and (255, 620]; the remaining 26 dates are too few
  assert.equal(views(x, x.map((_, i) => (i > 95 ? 1 : 0)), { minDates: 30, minNonzero: 10 }).length, 0);
});

test('12-month views: cluster bootstrap resamples series, and the sentence reports the difference', () => {
  const ci = clusterBoot([[1, 1], [0], [0, 0, 0]], rng(1), 500);
  assert.ok(ci[0] >= 0 && ci[1] <= 1 && ci[0] < ci[1]);
  const V = { current: { site: 0.2, combined: 0.1 }, span: { site: { views: 10, series: 4, datesMedian: 53, recommended: 0.3, recommendedInZone: 0.76, currentInZone: 0.66, diff: 0.1, diffCi: [0.077, 0.124], tied: false } } };
  assert.match(viewSentence(V, 'site'), /^Single site \(n = 10 views of 4 series; median 53 sampling dates per view\): span 0\.3 was most often within 1 SE of the lowest error \(76% of views\), against 66% for the default, 0\.2; difference \+10 percentage points \(95% CI \+7\.7 to \+12\.4/);
  assert.match(viewSentence({ ...V, span: { site: { ...V.span.site, recommended: 0.2 } } }, 'site'), /default \(0\.2\) was retained/);
});