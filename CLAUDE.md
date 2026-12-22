# CLAUDE.md

Proof-of-concept dashboard for the [Canadian iMicroSeq Data Portal](https://imicroseq-dataportal.ca/). Full details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md). Non-developer procedures: [docs/SOP.md](docs/SOP.md).

## Hard constraints

- Hosting is **Cloudflare Workers free tier**. No paid features (KV/D1/R2 not used; Cache API only).
- Find samples (home page) is the only paid call: Claude Haiku through the Worker, capped by a $5/month Anthropic workspace spend limit, behind Turnstile and a WAF rate limit (docs/SOP.md, section 10).
- Data is fetched **live** from the portal GraphQL API wherever possible. Viral loads and the backup numbers shown when the portal is down are precomputed (Cloudflare Workers Builds, on push to main and on Mondays and Thursdays via the Worker cron and a deploy hook), viral loads because measurement values are text and can't be aggregated by the API.
- No domain names in code: all paths are relative. Domains live only in `wrangler.toml`.
- Keep every existing disclaimer text on the pages word-for-word.
- Code style: plain, minimal ("caveman") vanilla JS ES modules. No framework, no bundler, no new runtime dependencies.
- Other public text (every page except where stated otherwise, such as `/analysis`) is concise and written for a general audience with limited scientific knowledge.
- Analyses (`/analysis` page text, `public/analysis/index.json` entries, and the README, PLAN, PEAKS and any later write-up under analysis/) are written in concise scientific style, as in a journal article: Summary, Methods, Results, Limitations, References; past tense for methods and results; exact quantities with units, n and 95% intervals where available; descriptive headings; no conversational phrasing, second person or rhetorical questions. The page text must be readable by a first-year PhD student from another field: say why each step was done and what a number means, and define technical terms in `public/js/glossary.js` (pop-ups on hover, tap and focus).

## Layout

| Path | Purpose |
|---|---|
| `cf-worker/index.ts` | Worker: `POST /api/graphql` cached proxy, `/api/ask` (Find samples), `POST /api/download` (Find samples download: Turnstile, then the portal's `/download` streamed), `/tiles/...` CARTO proxy, cron (Mon, Thu) that calls `DEPLOY_HOOK_URL`; all else static |
| `cf-worker/ask.ts` | Find samples, Worker half: Claude prompt, answer schema, Claude and Turnstile calls |
| `public/js/config.js` | Every tunable (fields, labels, colours, thresholds, API URLs) |
| `public/js/rules.js` | Data rules shared by browser and scheduled build |
| `public/js/backup.js` | Home page and Sample breakdown queries, shared by browser and scheduled build; `orBackup()` shows `public/data/backup.json` if the portal fails or takes over 20 s |
| `public/js/api.js` | `gql()` (proxy; also direct if the proxy fails or is slow), SQON helpers, `aliased()`/`aliasedMany()` multi-block queries, `fieldList()` |
| `public/js/charts.js` | Vega-Lite config, panel loading/error states, data tables, URL state, footer |
| `public/js/index.js`, `public/js/map.js` | At a Glance page |
| `public/js/dashboard.js`, `public/js/viral.js` | Interactive Dashboard page (`public/js/viral.js` and `public/js/compare.js` also draw the beta graphs, with `beta: true`) |
| `public/qa.html`, `public/js/qa.js` | Data quality checks page (not in the menu; linked from the dashboard footer) |
| `public/beta.html`, `public/js/beta.js` | Beta page at `/beta` (linked only from the wave characteristics write-up): viral loads and Compare sites graphs with the trend and wave peaks the wave characteristics analysis recommends, for review; old `#ask` and compare links redirect |
| `public/js/waves.js` | Beta graphs' method: 196-day LOESS on the log scale, wave peaks, spline check. Same maths as `analysis/wave-characteristics/lib.mjs` (`test/beta.test.js` checks) |
| `public/compare.html`, `public/js/compare.js` | Compare sites at `/compare`: viral load trends at up to 15 sites, each as % of its own peak; linked from viral loads |
| `public/analysis.html`, `public/js/analysis.js` | Analyses at `/analysis` (linked from no page): list from `public/analysis/index.json`, `?a=<id>` loads `public/js/analysis-<id>.js` with its committed results file |
| `public/js/analysis-loess-span.js` | LOESS span analysis page part: every number from `public/analysis/loess-span/results.json` and `public/analysis/loess-span/peaks.json` |
| `public/js/analysis-wave-characteristics.js` | Wave characteristics analysis page part: every number from `public/analysis/wave-characteristics/results.json` and `public/analysis/wave-characteristics/swarm.json` |
| `public/js/analysis-wave-examples.js` | Its worked examples: real series drawn with the beta graphs' code, from `public/analysis/wave-characteristics/examples.json` |
| `public/js/glossary.js` | Definitions of technical terms on `/analysis`: `define()` underlines the first use per section and opens a pop-up on hover, tap or focus |
| `analysis/wave-characteristics/` | Wave characteristics analysis, run by hand, never in the build: `analysis/wave-characteristics/run.mjs` (results), `analysis/wave-characteristics/examples.mjs` (worked examples, after the run), `analysis/wave-characteristics/swarm/confirm.mjs` (further methods and checks), `analysis/wave-characteristics/lib.mjs` (smoothers, wave detection), `analysis/wave-characteristics/README.md` |
| `analysis/loess-span/` | LOESS span analysis, run by hand, never in the build: `analysis/loess-span/snapshot.mjs` (freeze data), `analysis/loess-span/run.mjs` (results), `analysis/loess-span/run-window.mjs` (post hoc, 12-month display windows), `analysis/loess-span/lib.mjs` (smoothers), `analysis/loess-span/peaks.mjs` (check against clinical peaks, rules in `analysis/loess-span/PEAKS.md`), `analysis/loess-span/README.md` |
| `public/js/ask.js` | Find samples (proof of concept), on the home page after Samples Captured Over Time: a question becomes portal filters via Claude Haiku, with a download of every matching sample |
| `scripts/ask-check.mjs` | Live check of Find samples answers (~30 Claude calls, costs cents) |
| `scripts/build-viral-loads.mjs` | Nightly build of `public/data/viral/` (gitignored) |
| `scripts/build-backup.mjs` | Same build: `public/data/backup.json` (gitignored) |
| `test/` | `node:test` unit tests, including a docs path check |

## Commands

```bash
npm run dev          # wrangler dev (restart it after adding files: file watching doesn't work on /mnt/d)
npm test
npm run build:data   # ~10 min, fetches all RT-PCR records
npm run build        # test + build:data; the Workers Builds build command
npm run cf:deploy    # emergency manual deploy to staging; never run --env production from this repo
node scripts/ask-check.mjs  # live ask check against npm run dev (needs ANTHROPIC_API_KEY in .dev.vars; costs cents)
```

## Arranger API quirks

Aggregation fields are `data__<field>`; SQON `fieldName` uses `data.<field>` (except top-level fields such as `organization`, the study ID: bare name, listed in `TOP_LEVEL_FIELDS`); date fields filter as epoch ms and only support `stats`/`histogram`; `filters` and `filter_by_term` need a group (`{op:'and',content:[…]}`); `op:'not'` works; row paging past 10,000 needs `searchAfter`; sorted pages over ~1,000 rows can time out; the portal's `/download` (form POST `params`) returns every row unless the request asks for a limit (the portal's page asks for 22K). Stored values may carry ontology ids (`"Alberta [GAZ:00002566]"`); `trimBrackets()` strips them.

## Data specification

`data_specification/fields.tsv` and `data_specification/enums.tsv` describe every field. `query_examples/` has a reference Arranger client. Both folders are local only (gitignored).
