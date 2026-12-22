// Worked examples of the wave characteristics write-up: real series from the frozen snapshot, with the waves found
// under span 0.2 and under the recommended window, on the full record and on one season only.
// Output: public/analysis/wave-characteristics/examples.json (the page draws it with the beta graphs' own code).
// Usage: node analysis/wave-characteristics/examples.mjs   (seconds; after run.mjs, which chooses the setting)
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { COMPARE_SITES, SARS2 } from '../../public/js/config.js';
import { median } from '../loess-span/lib.mjs';
import { METHODS, waves, covered } from './lib.mjs';

const PUB = join(import.meta.dirname, '..', '..', 'public', 'analysis', 'wave-characteristics');
const R = JSON.parse(readFileSync(join(PUB, 'results.json'), 'utf8'));
const best = R.methods.find((m) => m.id === R.bestLoess), SPAN = 0.2, FLU = 'Influenza A virus', MIN_DATES = 100;
const SEASONS = [['2023-24', '2023-08-01', '2024-07-31'], ['2024-25', '2024-08-01', '2025-07-31']];
const snap = JSON.parse(gunzipSync(readFileSync(join(import.meta.dirname, '..', 'loess-span', 'snapshot', R.snapshot.split('/').at(-1)))));

const DAY = 86400000, day = (d) => Date.parse(d) / DAY, iso = (n) => new Date(Math.round(n) * DAY).toISOString().slice(0, 10);
const sig = (v) => Number(v.toPrecision(6));
const sem = (v) => { const m = v.reduce((a, b) => a + b, 0) / v.length; return v.length > 1 ? Math.sqrt(v.reduce((s, q) => s + (q - m) ** 2, 0) / (v.length - 1) / v.length) : 0; };

// The site's series with the most dates, as the graphs choose it.
function pick(site, organism) {
  const s = snap.series.filter((q) => q.kind === 'site' && q.site === site && q.organism === organism && q.x.length >= MIN_DATES).sort((a, b) => b.x.length - a.x.length)[0];
  return s && { id: s.id, site, organism, gene: s.gene, unit: s.unit, dates: s.dates, y: s.y.map(sig), n: s.n, sem: s.reps.map((v) => sig(sem(v))) };
}

const FIT = { span: (x, y) => METHODS.span.fit(x, y, SPAN), window: (x, y) => METHODS.logwin.fit(x, y, best.setting, best.kappa) };
function found(m, dates, y) {
  const x = dates.map(day);
  return waves(FIT[m](x, y), x[0], best.P).filter((w) => covered(x)(w.peak))
    .map((w) => ({ peak: iso(w.peak), onset: iso(w.on50), dur: Math.round(w.dur), height: sig(w.height) }));
}
// Days covered by the nearest `span` of the samples around a date: twice the distance to the furthest of them.
function spanDays(dates, at) {
  const d = dates.map((t) => Math.abs(day(t) - day(at))).sort((a, b) => a - b), q = Math.round(SPAN * d.length);
  return { samples: q, days: Math.round(2 * d[q - 1]) };
}

const flu = COMPARE_SITES.map((s) => pick(s, FLU)).filter(Boolean), sars = pick('Edmonton Goldbar', SARS2);
const between = (list, a, b) => list.filter((w) => w.peak >= a && w.peak <= b);
const highest = (list) => list.reduce((a, b) => (!a || b.height > a.height ? b : a), null);

// Each influenza A season fitted twice: on the full record, and on that season's 12 months only.
const seasons = flu.flatMap((s) => SEASONS.map(([season, from, to]) => {
  const k = s.dates.map((_, i) => i).filter((i) => s.dates[i] >= from && s.dates[i] <= to), dates = k.map((i) => s.dates[i]), y = k.map((i) => s.y[i]);
  const row = { id: s.id, site: s.site, season, from, to, n: dates.length };
  for (const m of Object.keys(FIT)) row[m] = { full: between(found(m, s.dates, s.y), from, to), year: found(m, dates, y) };
  const at = highest(row.window.full).peak;
  row.reach = { full: spanDays(s.dates, at), year: spanDays(dates, at) };
  return row;
}));
// Median absolute change of the highest wave between the two fits, and seasons with more than one wave.
const change = Object.fromEntries(Object.keys(FIT).map((m) => {
  const p = seasons.map((r) => [highest(r[m].full), highest(r[m].year)]), diff = (f) => Math.round(median(p.map(([a, b]) => Math.abs(f(a) - f(b)))));
  return [m, {
    peak: diff((w) => day(w.peak)), onset: diff((w) => day(w.onset)), dur: diff((w) => w.dur), durFull: Math.round(median(p.map(([a]) => a.dur))), durYear: Math.round(median(p.map(([, b]) => b.dur))),
    several: [seasons.filter((r) => r[m].full.length > 1).length, seasons.filter((r) => r[m].year.length > 1).length],
  }];
}));

const out = {
  snapshot: R.snapshot, span: SPAN, window: best.setting, organism: FLU, missing: COMPARE_SITES.filter((s) => !flu.some((f) => f.site === s)), minDates: MIN_DATES,
  series: flu, seasons, change, sars: { ...sars, waves: { span: found('span', sars.dates, sars.y), window: found('window', sars.dates, sars.y) } },
};
writeFileSync(join(PUB, 'examples.json'), `${JSON.stringify(out)}\n`);
console.log(`${flu.length} influenza A sites, ${seasons.length} site-seasons; no series: ${out.missing.join(', ')}`);
console.log(change);
console.table(seasons.map((r) => ({ site: r.site, season: r.season, reach: `${r.reach.full.samples}: ${r.reach.full.days} d / ${r.reach.year.samples}: ${r.reach.year.days} d`, ...Object.fromEntries(['span', 'window'].flatMap((m) => ['full', 'year'].map((k) => [`${m} ${k}`, r[m][k].map((w) => `${w.peak} ${w.dur}`).join(', ')]))) })));
