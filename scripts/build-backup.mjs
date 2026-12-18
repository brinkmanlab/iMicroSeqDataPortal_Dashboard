// Scheduled build of the backup numbers: the answers behind the home page and the sample breakdown,
// saved as public/data/backup.json, which the pages show when the data portal is down (public/js/backup.js).
// Run: npm run build:data   (first step; ~15 requests, a few seconds, ~1 MB)
// A failed request fails the build (exit 1, previous file left in place).
import { writeFile, rename } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { aliasedParts } from '../public/js/api.js';
import { DATE_FIELD, EXPLORER_FIELDS } from '../public/js/config.js';
import { INDEX_QUERY, indexVars, DIMS_QUERY, readDims, countsOf, splitBy, EXPLORER_VALUES } from '../public/js/backup.js';
import { gql } from './build-viral-loads.mjs';

const OUT = fileURLToPath(new URL('../public/data/backup.json', import.meta.url));

// query(query, variables) -> data. One request at a time, to go easy on the portal.
export async function buildBackup(query) {
  const index = (await query(INDEX_QUERY, indexVars())).analysis;
  if (!index.hits.total) throw new Error('the portal reports 0 samples');
  const dims = (await query(DIMS_QUERY)).analysis.aggregations;
  // Same dates as the home page, so both find their months in by['Year-Month'].
  dims[`data__${DATE_FIELD}`] = index.aggregations[`data__${DATE_FIELD}`];
  const read = readDims(dims);
  const by = {};
  for (const field of Object.keys(EXPLORER_FIELDS)) {
    by[field] = {};
    for (const part of aliasedParts(splitBy(field, read), countsOf(EXPLORER_VALUES))) {
      Object.assign(by[field], (await query(part.query, part.variables)).analysis);
    }
  }
  return { generatedAt: new Date().toISOString(), index, dims, by };
}

async function main() {
  const t0 = Date.now();
  const backup = await buildBackup(gql);
  const text = JSON.stringify(backup);
  await writeFile(`${OUT}.tmp`, text);
  await rename(`${OUT}.tmp`, OUT);
  console.log(`Backup: ${backup.index.hits.total} samples, ${(text.length / 1e6).toFixed(2)} MB, to ${OUT} in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error(`FAILED: ${err.stack || err}`);
    process.exit(1);
  });
}
