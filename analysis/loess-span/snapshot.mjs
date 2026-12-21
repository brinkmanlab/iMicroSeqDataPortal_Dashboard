// Freezes the viral load series used by the LOESS span analysis into one gzipped JSON file, so the
// analysis can be rerun on exactly the same data later.
// Input: the scheduled build's files in public/data/viral/ (run `npm run build:data` first if they are missing).
// Output: analysis/loess-span/snapshot/<generatedAt date>.json.gz
// Usage: node analysis/loess-span/snapshot.mjs
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { join } from 'node:path';
import { siteSeries, statSeries } from '../../public/js/viral.js';

const ROOT = join(import.meta.dirname, '..', '..');
const VIRAL = join(ROOT, 'public', 'data', 'viral');
const OUT = join(import.meta.dirname, 'snapshot');
export const MIN_DATES = 30; // series with fewer dates are left out
export const MIN_NONZERO = 10; // and so are series that are almost all zeros

const read = (p) => JSON.parse(readFileSync(p, 'utf8'));
const day = (iso) => Math.round(Date.parse(iso) / 86400000);

// Every organism x gene x unit leaf of a viral file.
function* leaves(file) {
  for (const [organism, genes] of Object.entries(file)) {
    for (const [gene, units] of Object.entries(genes)) {
      for (const unit of Object.keys(units)) yield { organism, gene, unit };
    }
  }
}

// Dashboard rows -> the snapshot's compact series, or null when too short or almost all zeros.
function compact(meta, rows, reps) {
  if (rows.length < MIN_DATES || rows.filter((r) => r.value > 0).length < MIN_NONZERO) return null;
  const s = { ...meta, dates: rows.map((r) => r.date), x: rows.map((r) => day(r.date)), y: rows.map((r) => r.value), n: rows.map((r) => r.n) };
  if (reps) s.reps = reps;
  return s;
}

const idx = read(join(VIRAL, 'index.json'));
const series = [];
for (const p of idx.p.filter((q) => q.n !== 'Not Applicable')) { // left out of the dashboard menus too
  for (const c of p.c) {
    for (const s of c.s) {
      const file = read(join(VIRAL, 'site', `${s.id}.json`));
      for (const l of leaves(file)) {
        const rows = siteSeries(file, l.organism, l.gene, l.unit, false);
        // Raw values per date (site files only), for the replicate check.
        const leaf = file[l.organism][l.gene][l.unit];
        const byDate = new Map(leaf.d.map((d, i) => [d, leaf.v[i]]));
        const reps = rows.map((r) => byDate.get(r.date));
        const out = compact({ kind: 'site', id: s.id, province: p.n, city: c.n, site: s.n, ...l }, rows, reps);
        if (out) series.push(out);
      }
    }
    // Combined views: a city with two or more sites (Site "All"), and every province (City "All").
    if (c.s.length >= 2) {
      const file = read(join(VIRAL, 'city', `${c.id}.json`));
      for (const l of leaves(file)) {
        const out = compact({ kind: 'combined', id: c.id, province: p.n, city: c.n, site: null, ...l }, statSeries(file, l.organism, l.gene, l.unit, false));
        if (out) series.push(out);
      }
    }
  }
  const file = read(join(VIRAL, 'province', `${p.id}.json`));
  for (const l of leaves(file)) {
    const out = compact({ kind: 'combined', id: p.id, province: p.n, city: null, site: null, ...l }, statSeries(file, l.organism, l.gene, l.unit, false));
    if (out) series.push(out);
  }
}

mkdirSync(OUT, { recursive: true });
const name = `${idx.generatedAt.slice(0, 10)}.json.gz`;
writeFileSync(join(OUT, name), gzipSync(JSON.stringify({ generatedAt: idx.generatedAt, minDates: MIN_DATES, minNonzero: MIN_NONZERO, series })));
console.log(`${series.length} series (${series.filter((s) => s.kind === 'site').length} single site) -> snapshot/${name}`);
