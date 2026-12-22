# Architecture

Proof-of-concept dashboard for the [Canadian iMicroSeq Data Portal](https://imicroseq-dataportal.ca/). Vanilla JavaScript (ES modules), no framework, no bundler. Charts: Vega-Lite. Map: Leaflet. Hosting: Cloudflare Workers free tier (a hard constraint, see [Free-tier budget](#free-tier-budget)).

## Overview

```
Browser ── pages, JS, viral data files ──► Cloudflare static assets (free, no Worker run)
   ├── POST /api/graphql ──► Worker ──► edge cache (1 h) ──► portal GraphQL API
   ├── POST /api/ask     ──► Worker ──► Turnstile check ──► Claude API (Haiku) ──► filters as JSON
   ├── POST /api/download ─► Worker ──► Turnstile check ──► portal /download ──► TSV, streamed
   └── GET  /tiles/...   ──► Worker ──► CARTO basemap (API key added here)
Push to main, or Worker cron (Mon, Thu) ──► deploy hook ──► Workers Builds: npm test ── build backup and viral files ── wrangler deploy
```

- Most data is queried live from the portal's Arranger GraphQL API through the Worker, which caches identical queries.
- Viral loads are the exception: the API cannot average values, so a job run twice a week downloads the RT-PCR records and writes small JSON files that ship with the site.
- If the portal is down, the home page and Sample breakdown show backup numbers saved by the same job. See [Portal down](#portal-down).
- Find samples (on the home page, proof of concept) is the only paid service: Claude Haiku turns a question into filters. See [Find samples](#find-samples).
- Only `/api/*` and `/tiles/*` run the Worker (`run_worker_first` in `wrangler.toml`). All other requests are free static-asset requests. No KV, D1 or R2; only the Cache API.

## Environments

| | Staging | Production |
|---|---|---|
| Domain | `imicroseq-dashboard.bfjia.net` | `dashboard.imicroseq-dataportal.ca` |
| Worker name | `imicroseq-dashboard` | `dashboard-imicroseq-dataportal-ca` (`[env.production]`) |
| Repo | `bfjia/iMicroSeq_Dashboard` (this one) | a separate production repo |
| Deploy command (Workers Builds setting) | `npx wrangler deploy --env=""` | `npx wrangler deploy --env production` |

Going to production is a pull request from this repo into the production repo, not a file copy. Never run `--env production` from this repo: the old production Worker keeps serving the production domain until cutover. See `docs/SOP.md`, section 9.

## Request flow per page

| Panel | Source | Requests | Rule |
|---|---|---|---|
| At a Glance: hero cards, map, cumulative chart (default view), environmental sites stacked bar | `loadIndex()` in `public/js/index.js` | 1 GraphQL request, shared by all four | Hits total; site buckets with `top_hits` (lat, lon, province); organism, collecting organisation and environmental site buckets; date stats and daily histogram. A second block, filtered to the last `ACTIVE_DAYS`, gives the Recent Samples hero count and the active sites (Sites hero card's second line, map colours). "Now" is rounded to UTC midnight so the cache key is stable all day. |
| Monthly by organism | `monthlyByOrganism()` | 1 more (3 requests), when the Monthly button is pressed | One aliased aggregation block per calendar month (~175 blocks, ~0.5-0.8 s), through `aliasedMany`. Largest 7 organisms keep a colour, the rest are "Other". |
| Map | `public/js/map.js` | 0 extra (reuses the index query), plus map tiles | One marker per location: sites at the same coordinates share a marker sized by their total samples, whose tooltip lists each site. Sites with no usable GPS (175 of 670 when measured: "Not Provided", "Restricted Access" or blank in the sampled record) sit at the province capital from `public/data/ProvinceCapitalCoords.csv`. Samples with no site (~19,662) are not shown and not counted on the page. Click a marker: a popup lists its sites, each with a viral loads link (`dashboard.html?site=<name>#viral`, only for sites with at least `MAP_VIRAL_MIN_SAMPLES` (10) samples) and a portal link (`PORTAL_EXPLORER_URL?filters=<SQON on data.geo_loc_name_site>`, the stored value). |
| Explorer | `public/js/dashboard.js` | 1 "dimensions" request, then 1 per chart | Dimensions: buckets per field, date stats, daily histogram. Category x category: one aliased block per top-7 segment value plus one "Other" block. Time axis: one block per period. All through `aliasedMany`. Values differing only by ontology suffix are merged. Totals match the dimension totals exactly. Segments are drawn at least 0.6% of the tallest bar (`MIN_SHARE`) so tiny ones still show their colour; tooltips and table show true counts. |
| Data quality checks | `public/qa.html`, `public/js/qa.js`; linked from the Interactive Dashboard footer (old `dashboard.html?qa=1` links redirect) | 1 field-list request (`configs { extended }`: every `data.*` field with its type), then 1+ per check as it scrolls into view and on each dropdown change, + `public/data/viral/meta.json` | A sticky "Only this collecting organisation" bar (`QA_FILTER_FIELD`, URL `org`) adds that filter to every live query (blocks `and` it with their own conditions; on change, drawn reports redraw); viral measurements say they are not filtered. Field dropdowns list every portal field (key fields first); "Group by" uses `QA_GROUP_FIELDS`, largest `QA_MAX_GROUPS` (60) groups. Blank = the exact `__missing__` bucket; "not provided" = `NULL_TERMS` among the top 200 buckets (exact below 200 values); recorded = the rest; numbers and dates use `stats.count`. Completeness: key (`COMPLETENESS_FIELDS`, `REQUIRED_FIELDS` marked) or all fields, one request. By group: one aliased block per group value. Latest sample: one block per group with date `stats.max`. Field profile: buckets (max 5,000) with value patterns (`valuePattern`) and spellings; numbers/dates: stats, then a histogram (~40-60 bins), dates also count after today. Over time: one block per year or month (date histogram gives the period totals), top 5-7 values coloured. One value per item: one block per value of whichever field has fewer values (max 1,000), names compared after `trimBrackets`. Spelling: values in `QA_NAME_FIELDS` equal after `trimBrackets`, lower case and collapsed spaces, plus values with ";" outside brackets. Coordinates: site buckets with `top_hits`, `parseCoord` per site. Viral measurements: counts the scheduled build writes to `public/data/viral/meta.json`. Many-block queries go through `aliasedMany` (80 blocks per request, under the proxy's 64 KB body limit). |
| Viral loads | `public/js/viral.js` | `public/data/viral/index.json` (no-cache) + 1 data file per selection (`?v=<generatedAt>`) + 1 live request for the stored province, city, site and assay values (portal links only; the chart draws without links if it fails) | Static files from `public/data/viral/`, rebuilt Mondays and Thursdays and on every push to `main`. Default view: Alberta / All / All / Influenza A virus / all genes / C/ml, last 12 months. Dates: From and To are kept when any other choice changes and not trimmed to the data (`dateWindow`); the x-axis is fixed to them (`xScale`), so gaps show. The 3m, 6m, 12m and All presets (`rangeStart`) count back from the latest date of the series shown. No data in the window: the chart snaps to the last 12 months up to the latest data point and `rangeNote` gives the series' first and last dates; the chosen dates come back when the next selection has data in them, unless the viewer changed the dates on screen. URL dates must be real `yyyy-mm-dd` days (`day`). Site dropdown: sites whose `last` is over `ACTIVE_DAYS` ago get `HISTORIC_SUFFIX` (`resolve`). Menu changes (`choose`): a Province, City or Site change that lands on City or Site All sets Site (for City All), Gene Target to All and the unit to `VIRAL_UNIT` (C/ml); a new organism starts at Gene Target All; any Province, City or Site change sets the LOESS span back to the view's default (`LOESS_SPAN` 0.2 for one site, `LOESS_SPAN_AREA` 0.1 combined), even one from the URL or typed in; URL choices are kept as given until then. Unit (`resolve`, then `update`): the unit wanted if the selection has it; else `VIRAL_UNIT` when City or Site is All; else the unit with the most dates in the loaded file (`bestUnit`, as Compare sites). The unit never filters the City or Site menus. Layout (`.viral-split` in `public/styles.css`): from 1100 px wide the choices are a column beside the chart (dropdowns two per row), at most the window's height under the header, and the chart is as tall as that column (`contain: size` on the chart's grid item, `viralSpec` height `'container'`), so a 16:9 screen shows choices and chart together; narrower, they stack and the chart is 560 px. The link at the end of the choices (`compareHref`) opens Compare sites with the same organism and chosen dates, at Gene Target All; with one site on screen, that site comes first, then `COMPARE_SITES`. |
| Compare sites | `public/compare.html`, `public/js/compare.js`; at `/compare` (`/compare/` redirects there), linked from viral loads; old `/beta?sites=…` and `/beta#compare` links redirect | `public/data/viral/index.json` (no-cache) + 1 site file per chosen site (max `COMPARE_MAX_SITES`, 15) | The same site files; nothing extra is built. "Add a site" marks historic sites as the viral loads Site menu does. Per site: the unit with the most dates for the organism and gene (`bestUnit`; genes pooled for All), the same LOESS as viral loads, but with span `COMPARE_LOESS_SPAN` (0.15) and Full-series LOESS on by default (fitted on the whole series), then trend and points multiplied by 100 / the trend's highest value between From and To (`scaleToPeak`), so each line peaks at 100%. LOESS is linear in y, so this equals scaling the data first: units and level differences drop out, ratios within a site stay (log scale = fold change). Compares timing and shape, not size; lab, gene target and sampling differences remain. Switching off "% of each site's peak" (`raw=1`) shows raw values (with a warning when units differ). Default sites: `COMPARE_SITES` (`compareDefaults`). Gene Target starts at All (the viral loads link passes no gene; a new organism resets it); a `gene` in the URL is kept. No portal links. Dates as on viral loads (same helpers), over all chosen sites' dates. Sites 9 to 15 reuse the palette's colours with dashed lines (`dashed`); chips and the legend show each site's line. Layout as on viral loads (`.viral-split`, plus `.compare-split`): Organism, Gene Target, Add a site, dates and switches in the column; the chosen sites (chips) on top of the chart, scrolling past three rows; notices under them; the chart fills the rest. The chart side is `min(560px, window height under the header)` tall, the column's hairline runs as tall. |
| Beta graphs | `public/beta.html`, `public/js/beta.js`, `public/js/waves.js`; at `/beta`, linked only from the wave characteristics write-up on `/analysis` | As viral loads and Compare sites | The same two graphs (`initViral` and `compareSites` with `beta: true`) with the method the wave characteristics analysis recommends, for review; the live graphs are unchanged. Trend (`windowTrend`): LOESS degree 2 on log values in a fixed window of `WAVE_WINDOW` (196) days, always fitted on the whole series, so the dates chosen don't change the line. Log values make it run below the mean of the points. Peaks (`wavePeaks`): at least 2-fold above the troughs on both sides and 10% of the highest trend value; none within 28 days of either end of the data or near a gap over 21 days; hollow when the REML penalized spline has no wave within 42 days. Viral loads marks peaks for a single site only (combined series were not tested), starts at the first `COMPARE_SITES` site, and can add the dashboard's trend as a dashed line; Compare sites can switch to its current trend. Same maths as `analysis/wave-characteristics/lib.mjs` (`test/beta.test.js`). |
| Analyses | `public/analysis.html`, `public/js/analysis.js`, one page part per analysis (`public/js/analysis-loess-span.js`); at `/analysis`, linked from no page (like `/beta`) | `public/analysis/index.json` (no-cache) + the chosen analysis' results (`public/analysis/loess-span/results.json`, `?v=<ranAt>`) | Analyses run by hand on a frozen copy of the data (`analysis/<id>/` in the repo, never in the build); the page only draws their committed results and says the data date. A card per analysis (`?a=<id>`, default the first). Technical terms have pop-up definitions (`public/js/glossary.js`: hover, tap or keyboard focus; first use per section; full list at the end). The wave characteristics write-up has worked examples drawn with the beta graphs' code (`public/js/analysis-wave-examples.js`) from committed series, so they don't change with the data. LOESS span: short answers, a series picker (URL `organism`, `series`) with held-out error per span and the one-standard-error zone, results across all series, span versus window in days by series length and organism, simulated peaks and latest-week revision, other smoothers against the bar set in advance, and the method. Method and rerun: [analysis/loess-span/README.md](../analysis/loess-span/README.md). |
| Find samples | `public/index.html` (`/#ask`, after Samples Captured Over Time; old `/beta#ask` links redirect), `public/js/ask.js` | On first focus of the box: `GET /api/ask` (Turnstile site key), the Turnstile script, 1 field-values request (`VOCAB_QUERY`). Per question: 1 `POST /api/ask`, 1 count request, plus 1 ID request if the answer has IDs. Per download: 1 form `POST /api/download` | See [Find samples](#find-samples). |

Each panel loads when it scrolls near the viewport (`whenVisible`). Identical queries in one page view are memoised (`public/js/api.js`).

## Worker

`cf-worker/index.ts`.

| Route | Behaviour |
|---|---|
| `POST /api/graphql` | Forwards to the portal Arranger endpoint. Cache key = SHA-256 of the body. Stores only 200 responses without GraphQL `errors`, for 3600 s. Sets `x-cache: HIT` or `MISS` and `x-fetched-at` (shown in the footer). Rejects non-POST (405), bodies over 64 KB (413) and any body containing `mutation` (400). Cloudflare compresses the response. |
| `GET /api/ask` | `{siteKey, maxChars}`: the Turnstile site key (`TURNSTILE_SITE_KEY`) for Find samples. |
| `POST /api/ask` | `{q, token}` -> Claude's filters as JSON. See [Find samples](#find-samples). |
| `POST /api/download` | Form `sqon`, `token` -> every matching sample as TSV (study ID, then every portal column), streamed from the portal's `/download`. Same origin, body ≤ `DOWNLOAD_MAX_BODY`, Turnstile; errors are JSON (`verify`, `portal`, `filter`, `unavailable`). See [Find samples](#find-samples). |
| `GET /tiles/light_all/{z}/{x}/{y}{r}.png` | Fetches the CARTO basemap tile with `CARTO_API_KEY`, cached at the edge for a week; errors are not cached. Returns 503 if the secret is missing, 404 for out-of-range tiles. |
| anything else | `ASSETS` (static files). |
| cron `30 8 * * MON,THU` (`[triggers]` in `wrangler.toml`) | POSTs to the `DEPLOY_HOOK_URL` secret, which starts a Workers Build of `main`. Logs an error if the secret is missing or the hook fails. |

If the proxy fails or has not answered after 4 s (`HEDGE_MS`), `public/js/api.js` also calls the portal API directly; the first good answer wins. The proxy request keeps running so its answer is cached (unless the visitor leaves); a direct request that loses is cancelled. If both fail: one last direct try after 0.8 s. So a slow query costs at most one extra portal request. The first answer is the only one used, so numbers don't change after they appear. Panels still loading after 2 s (`SLOW_MS`) show `SLOW_MESSAGE` and an estimated bar: ~85% full `HEDGE_MS + PORTAL_SLOW_MS` after loading started, then a slow creep to 95% (`slowNote` in `public/js/charts.js`); still with reduced motion. The footer bracket after the caching sentence follows `x-cache` (`source` in `public/js/api.js`, `sourceText` in `public/js/charts.js`): loading, live or cached copy, with the oldest fetch time on the page. Static headers (browser cache lifetimes) are in `public/_headers`.

### Portal down

A query with no answer after 20 s (`PORTAL_TIMEOUT_MS`) counts as failed, so a portal that hangs is treated like one that refuses. Then:

| Part | Shows |
|---|---|
| Home page cards, map and charts; Sample breakdown (every field pair) | Backup numbers from `public/data/backup.json`, with "Data portal unreachable. Showing numbers from <date>." in red under the page title (`backupText` in `public/js/charts.js`) and the time in the footer |
| Viral loads, Compare sites | As usual (static files); viral loads draws without portal links, after its links query fails (up to 20 s) |
| Find samples, its download, data quality checks | An error: any filter is possible, so nothing can be saved ahead |

`orBackup(live, saved)` in `public/js/backup.js` tries the portal and, if that fails, loads the backup file. From then on the page stays on the backup until it is reloaded, so nobody waits 20 s on every click. No backup file: the panel shows the portal's error, as before. Answers in the Worker's 1-hour cache still count as live, so the backup appears once those run out.

`public/data/backup.json` (~1 MB, ~95 KB gzipped; a free static file) holds the raw answers to the pages' own queries: `index` (`INDEX_QUERY`), `dims` (`DIMS_QUERY`) and `by.<field>` (counts of every explorer field, per block of `splitBy(field)`). Pages and build share the query text, so they can't drift apart.

## Scheduled pipeline

Cloudflare Workers Builds, connected to the repo in the Cloudflare dashboard (settings live there, not in the repo; see `docs/SOP.md`, section 3). Triggers: every push to `main`, and the Worker's cron (Mondays and Thursdays, 08:30 UTC) calling the deploy hook. Use day names in the cron: Cloudflare counts 1 as Sunday. Non-production branch builds are off. No deploy token is stored in GitHub.

1. Clone `main`; Node 24 from `.nvmrc`; install dependencies from `package-lock.json`.
2. Build command `npm run build`: `npm test`, then `npm run build:data` runs `scripts/build-backup.mjs` (backup numbers, 15 requests, a few seconds) and `scripts/build-viral-loads.mjs` (~10 minutes; 227,138 RT-PCR rows, paging slows from ~0.5 s to ~6 s per page partway through).
3. Deploy command `npx wrangler deploy --env=""` (production: `--env production`).

Failure behaviour: if any step fails (for example the build finds a different row count than the API reported), nothing deploys and the site keeps the previous data. The build also writes to a temporary folder and swaps it in only on success. Builds are stopped after 20 minutes, so a very slow portal API means a missed rebuild, not a broken site.

Build output (`public/data/viral/`, gitignored): 420 files in the last full build (315 site, 92 city, 12 province, 1 index), plus `public/data/viral/meta.json` from now on, 9.4 MB raw, ~2.5 MB gzipped. Peak build memory ~217 MB. Values are rounded to 4 significant digits.

| File | Content |
|---|---|
| `public/data/viral/meta.json` | `{generatedAt, records, qa}`. The footer on every page reads the date; the data quality checks read `qa`. |
| `public/data/viral/index.json` | `{generatedAt, records, p:[{n,id,t,c:[{n,id,t,s:[{n,id,t,last}]}]}], lookup}`. `last` = the site's latest date with a value, any target. `p` is province > city > site; `t` = `{organism:{gene:[units]}}`; `lookup` maps site name to `[province, city]`. |
| `public/data/viral/site/<id>.json` | `{organism:{gene:{unit:{d:[dates], v:[[values]], r?:[[ratios]]}}}}` |
| `public/data/viral/city/<id>.json`, `public/data/viral/province/<id>.json` | Same shape, but `v[i]` and `r[i]` are `[n, sum, sumsq]` (`r[i]` is 0 when none) so groups combine exactly |

PMMoV ratios (`r`) currently exist only for Ontario (175 of 303 sites).

## Data rules

Shared by the browser and the build in `public/js/rules.js`; constants in `public/js/config.js`.

| Rule | Detail |
|---|---|
| `trimBrackets` | Removes ontology suffixes: `Alberta [GAZ:00002560]` becomes `Alberta`. |
| Null terms | `NULL_TERMS` (Not Provided, Not Applicable, Not Collected, Missing, Restricted Access, `__missing__`, blank) are excluded from hero counts. The old site counted them: sites 672 to 670, organisms 6 to 5, data sources 24 to 23. |
| Viral assay | Only `VIRAL_ASSAY` (RT-PCR) records. |
| Target organism | A blank target taxon counts as SARS-CoV-2. |
| Viral blanks | In the viral files, a blank or null-term city, site, gene or unit is one "(blank)" option, shown as "Not Provided" (`blankName()`). Provinces keep "Not Applicable", which the menu leaves out. |
| SARS-CoV-2 cap | Values above `SARS2_MAX` (2000) are dropped before averaging. The cap ignores units; kept from the old site. |
| Plottable values | Numeric text only. |
| Averages | Per-date mean and SEM. "All" views combine `[n, sum, sumsq]` exactly. |
| LOESS | Tricube weights, degree 2, span `LOESS_SPAN` (0.2) for one site and `LOESS_SPAN_AREA` (0.1) when several sites are combined (city or site "All"); the old site used 0.2 throughout and identical to R `loess(surface = "direct")`. Viewers can change the span on the page, within `LOESS_SPAN_MIN` to `LOESS_SPAN_MAX` (0.05 to 1). Fitted values are clamped at 0 and drawn as a monotone curve (smooth, never overshoots). With few points (e.g. 52 weekly dates with Full-series off) each local fit uses ~10 neighbours, so the curve follows the data closely. R reference scripts in `scripts/smoothing/`. |
| PMMoV normalisation | Target value divided by the mean of the same record's PMMoV values above 0 in the same unit. A record without PMMoV uses the mean PMMoV (above 0, same unit) of the records from the same site, collection date and collecting organisation, since many labs report PMMoV as its own record. **Awaiting scientific sign-off**, so there is no switch: `?norm_pmmov=1` turns it on, with a note on what was divided and which dates have PMMoV. |

Known data caveats: catchment population is empty (0% recorded, so per-capita rates are not offered); viral lineage is filled for only ~44 records; measurement units are mixed.

## Charts

- Palette (`PALETTE`): 8 colours validated for colour-blind separation, brand blue `#4A63E7` first. "Other" is gray (`OTHER_COLOR`). Never more than 8 colours on a chart; Compare sites draws up to 15 sites by reusing them with dashed lines. Map: active sites `ACTIVE_COLOR` (brand blue), historical `HISTORICAL_COLOR` (gray): hue and lightness both differ, so colour-blind viewers can tell them apart.
- Every chart has a legend or tooltip and a "Show data table" view with a "Download CSV" button (`dataTable()` in `public/js/charts.js`).
- Portal links: clicking a bar or point opens those records in the portal explorer in a new tab (`PORTAL_EXPLORER_URL?filters=<SQON>`; touch screens: first tap shows the tooltip, second tap opens). Rows carry `link` from `linkTo(sqon)`; `embed()` handles the click, also through the crosshair (voronoi) layers; aggregated charts add `detail: link`. Tooltips end with a "Data portal" line (`LINK_TIP`, "–" when there is no link); viral loads ends with the link text alone, centred, and nothing when there is no link (`LINK_LINE`: a zero-width-space title, drawn by `formatTooltip`), saying the portal shows the samples' sources (`citation_url`) and tables have a "Data portal" column (`LINK_COL`, left out of the CSV). Filters use the stored values (every ontology-id spelling of a label); "Other" = the values not shown on their own; periods are `>=`/`<` epoch-ms date ranges. Viral points link to the RT-PCR records at that place on that date where one of the 3 target slots matches the organism (blank or null term = SARS-CoV-2, as in the build), gene (unless All) and unit chosen (`or` over the slots); names renamed in the portal since the last build have no link. QA: completeness states (blank = `__missing__`, not provided = the null terms among the buckets read, recorded = `not` both), groups, values, histogram bins, field over time; not the coordinates check, viral measurement values, or the table-only checks. Number and date fields get no state links.
- URL state, so a view can be shared by copying the address: explorer `x`, `seg`, `pct`; QA `org`, `fields`, `gfield`, `group`, `lgroup`, `profile`, `tfield`, `period`, `each`, `one`; viral `province`, `city`, `site`, `organism`, `gene`, `unit`, `from`, `to`, `norm`, `log`, `span`; compare `organism`, `gene`, `sites` (site file ids), `from`, `to`, `span`, `log`, `raw`; beta the same keys with `window` instead of `span`, and `c_` before the compare ones; analyses `a`, LOESS span `organism`, `series`. Each page script touches only its own keys.

## Find samples

Proof of concept on the home page (`/#ask`): a question ("SARS-CoV-2 samples from the Banff site in Alberta") becomes portal filters and a portal explorer link. Nothing else: no chat, no analysis. Decisions: Claude Haiku 5.5 (`ASK_MODEL`), Turnstile on every question, a $5/month Anthropic spend limit, questions logged.

```
ask.js ── POST /api/ask {q, token} ──► Worker (cf-worker/index.ts, logic in cf-worker/ask.ts)
            1. same Origin, body ≤ 4 KB, question 1-200 characters (ASK_MAX_CHARS)
            2. ANTHROPIC_API_KEY and TURNSTILE_SECRET_KEY set, else 503
            3. Turnstile siteverify (token used once), else 403
            4. field values (VOCAB_QUERY, through the GraphQL edge cache) -> prompt
            5. answer cache: same question, day and prompt -> cached answer, no Claude call
            6. Claude Messages API (plain fetch), thinking off, effort low, JSON schema output
         ◄── {ok, reason, filters, has, date_from, date_to, population_min, population_max, ids, notes}
ask.js: words -> stored values (live), chips, SQON (api.js helpers), count, portalUrl()
```

| Part | Rule |
|---|---|
| Answer schema (`SCHEMA`, `cf-worker/ask.ts`) | Structured output: every field required, no free text. `reason`: none, off_topic, analysis, unclear. `notes`: analysis_ignored (a mixed question: filters kept, analysis dropped), value_range_dropped ("pH above 7" becomes "has pH"). Field names are enums: `ASK_FIELDS` (including the study ID, top-level `organization`) and `ASK_NAME_FIELDS` for filters, plus `ASK_HAS_FIELDS` for has. Every message the page shows is fixed text in `public/js/ask.js`. |
| Prompt (`buildPrompt`) | Fixed rules, then each `ASK_FIELDS` field with its live values (ontology ids and null terms removed, repeats merged, at most `ASK_MAX_VALUES`, most samples first), then the name and has fields, then four worked examples (the soil miss, "detected", an open date range, a mixed question). About 6,300 tokens (measured Dec 2026). Prompt-cached (5 minutes). The user message is today's date and the question in `<question>` tags. |
| Matching (`matchValues`, `resolve`) | Claude returns words; the page finds stored values: same text (every spelling, e.g. "Banff WWTP" and "BANFF WWTP"), else values containing the word as whole words ("Banff" -> "Banff WWTP"), else values the word contains (4+ letters). No match: the same text in another field, else a miss: "No environmental material matching “soil”." with the field's values (small fields) or names sharing a word (name fields) as one-click suggestions. |
| Chips and SQON (`buildSqon`) | One chip per value under "Filters applied", removable; messages for searches that end without results (rejected, error, 0 samples, no filters left), and words not found, are red (`.ask-error`); changes recount without calling Claude. Values of one field mean any of them (`in`), excludes are `not`, IDs are any of them (`or`), the rest all of them (`and`). Has data = `not in` every null spelling (`__missing__`, `NULL_TERMS` and the stored spellings seen); missing = `in` them. Dates: `>=` the first day, `<` the day after the last (epoch ms). Population (`ASK_POPULATION_FIELD`): `>=` min, `<` max + 1; while the field has no values (Dec 2026) the page says so. |
| IDs (`idQuery`, `idChips`) | One aggregation block per `ASK_ID_FIELDS` field, filtered to the IDs as typed, upper and lower case; the buckets left are the matches. |
| Turnstile | Script and widget load on the box's first focus (`execution: execute`, `appearance: interaction-only`, Managed mode on the widget); one fresh token per question. |
| Abuse and cost | Hard cap: the Anthropic workspace spend limit; at the limit Claude answers 400 ("usage limits") and the page says "unavailable". The workspace's rate limits are 0 for every model except Haiku, so the key can't run anything dearer; such a 429 ("the rate limit you configured") is an error, not "busy". A WAF rate-limiting rule on `/api/ask` (5 requests per 10 s per IP, blocked for 10 s) stops one address before the Worker runs, so it also protects the Worker's daily request allowance. Turnstile stops scripts without a browser. Revoking the key turns the page off at once. Measured Dec 2026 at Haiku prices ($0.10 in, $0.50 out per million tokens; cache writes 1.25x, reads 0.1x): about $0.00015 per question when the prompt is cached (another question in the last 5 minutes), about $0.0009 when not; median answer 1.7 s. |
| Download | A small "Download N samples (TSV)" link under the "Explore in the data portal ↗" button when the count is above 0 (an empty result would be a 0-byte file). A fresh Turnstile token, then a form POST into a hidden frame, so the file streams to disk and the page stays; a file never loads the frame, an error answer (JSON) does, and the note under the button shows it. The Worker reads the portal's table columns (`COLUMNS_QUERY`, 163 in Dec 2026, through the GraphQL edge cache), puts the study ID first (`STUDY_COLUMN`: top level, so not in the table), and posts `downloadParams` to `PORTAL_DOWNLOAD_URL` with no row limit; the body is passed straight through (no Worker CPU per byte). The portal's own page stops at 22K rows; its `/download` doesn't unless asked (its `downloads` config says `maxRows: 100`, which nothing enforces). Measured Dec 2026: 2.7 KB and ~1 ms of portal time per sample with every column (5,228 samples: 14 MB in 6 s; all 232,946: ~630 MB, ~4 minutes); the portal doesn't compress it, and the portal, not the line, is the slow part. Turnstile stops bots going through this site only: the portal's `/download` stays open to anyone. Log line: `download` (the filter), `outcome` (ok, turnstile_failed, portal_error, not_configured), `ms`. |
| Logging | One JSON line per question in Workers Logs (kept 7 days on the free plan): `ask` (the question text), `outcome` (ok, cached, refusal, turnstile_failed, not_configured, portal_error, claude_busy, claude_error, claude_bad_reply, claude_unreachable), `answer`, `in`, `out`, `cacheRead`, `cacheWrite`, `ms`, `error`. The notice under the box says questions may be sent to Claude and are kept in the logs for up to 7 days. |

`scripts/ask-check.mjs` sends 32 questions (study IDs, places, synonyms, dates, has data, IDs, off-topic and override attempts) through a local `npm run dev` and prints each answer, what the page would show, and whether it met the expectation. Dec 2026: 32 of 32, $0.004 per run; cached answers are free the rest of the day.

## Files map

| Path | Purpose |
|---|---|
| `public/index.html`, `public/js/index.js`, `public/js/map.js` | At a Glance page |
| `public/dashboard.html`, `public/js/dashboard.js` | Explorer, viral loads container |
| `public/qa.html`, `public/js/qa.js` | Data quality checks page |
| `public/beta.html`, `public/js/beta.js` | Beta page (hidden): viral loads and Compare sites graphs with the recommended trend; old `#ask` and compare links redirect |
| `public/js/waves.js` | Beta graphs' trend (LOESS window in days, log scale), wave peaks and spline check |
| `public/compare.html`, `public/js/compare.js` | Compare sites page |
| `public/analysis.html`, `public/js/analysis.js` | Analyses page (hidden): list of analyses, loads the chosen one's page part |
| `public/js/analysis-loess-span.js` | LOESS span analysis: draws `public/analysis/loess-span/results.json` and `public/analysis/loess-span/peaks.json` |
| `public/js/analysis-wave-characteristics.js` | Wave characteristics analysis: draws `public/analysis/wave-characteristics/results.json` and `public/analysis/wave-characteristics/swarm.json` |
| `public/js/analysis-wave-examples.js` | Its worked examples: draws `public/analysis/wave-characteristics/examples.json` with the beta graphs' code |
| `public/js/glossary.js` | Pop-up definitions of technical terms in both write-ups; add a term as one line in `TERMS` |
| `public/analysis/` | Analysis results, committed: `public/analysis/index.json` (the list), one folder per analysis |
| `analysis/loess-span/` | LOESS span analysis: plan, snapshot and run scripts, frozen data, clinical peaks check (`analysis/loess-span/peaks.mjs`, `analysis/loess-span/reference/clinical-peaks.json`), README (run by hand) |
| `analysis/wave-characteristics/` | Wave characteristics analysis: which smoother recovers wave onset, peak and duration, and comparably between sites (plan, `analysis/wave-characteristics/run.mjs`, README; run by hand, uses the LOESS span snapshot) |
| `public/js/ask.js` | Find samples (home page): question -> portal filters |
| `public/js/viral.js` | Viral loads panel (styles are in `public/styles.css`) |
| `public/js/config.js` | Every setting a maintainer changes |
| `public/js/api.js` | GraphQL client, SQON helpers, aliased queries, field list |
| `public/js/backup.js` | Home page and Sample breakdown queries, shared with the build; backup numbers when the portal is down |
| `public/js/rules.js` | Data rules shared with the build |
| `public/js/charts.js` | Vega config, panels, tables, URL state, footer |
| `public/styles.css` | Global styles |
| `public/_headers` | Browser cache headers |
| `public/data/` | `public/data/CAN.geo.json`, `public/data/ProvinceCapitalCoords.csv`, generated `public/data/viral/` and `public/data/backup.json` |
| `cf-worker/index.ts` | Worker |
| `cf-worker/ask.ts` | Find samples, Worker half: prompt, answer schema, Claude and Turnstile calls |
| `scripts/build-viral-loads.mjs` | Scheduled viral build |
| `scripts/build-backup.mjs` | Scheduled backup numbers |
| `scripts/ask-check.mjs` | Live check of Find samples answers (costs cents) |
| `scripts/smoothing/` | R LOESS reference scripts |
| `wrangler.toml` | Worker name, domains, assets, `run_worker_first` |
| `test/` | Tests |

## Secrets

| Secret | Where | Used for |
|---|---|---|
| `CARTO_API_KEY` | Worker secret, set per Worker (environment); `.dev.vars` locally (gitignored) | Basemap tiles |
| `DEPLOY_HOOK_URL` | Worker secret, set per Worker | Scheduled rebuild (anyone with the URL can start a build) |
| `ANTHROPIC_API_KEY` | Worker secret, set per Worker; `.dev.vars` locally | Find samples: Claude. A key in its own Anthropic workspace with a $5 monthly spend limit |
| `TURNSTILE_SECRET_KEY` | Worker secret, set per Worker; `.dev.vars` locally (Cloudflare's test key) | Find samples: checks the bot-check token |
| `TURNSTILE_SITE_KEY` | Worker secret, set per Worker; `.dev.vars` locally (test key) | Find samples: the widget. Public, but kept as a secret so deploys keep it |

Deploy credentials are managed by Cloudflare (Workers Builds); the Cloudflare GitHub app has read access to the repo.

Never put a key in `public/` or commit it. Who rotates them: `<fill in: name or role>`.

## Free-tier budget

| Limit | Value | Use here |
|---|---|---|
| Worker requests | 100,000 per day | Mostly map tiles, ~15-25 per map view; plus uncached GraphQL queries |
| Worker CPU | 10 ms per request | Proxy and tile code is light |
| Static files | 20,000 | One file per viral site, city and province, plus the pages; count them after a build (`find public -type f \| wc -l`) |
| Workers Builds | 3,000 build minutes per month, 20 minutes per build, 1 at a time | ~15 minutes per build, ~180 minutes per month (twice a week plus merges) |
| Cron triggers | 5 per account | 1 |
| WAF rate limiting rules | 1 per domain (free plan: per IP, 10 s period) | 1: `/api/ask` |
| Workers Logs | 0.5 GB per day per account, kept 7 days (new pricing from Dec 2026) | One short line per ask question or download |

At the request limit, data queries fall back to the portal API directly (slower, uncompressed) and basemap tiles fail. Static pages keep working. 

### Request size and splitting

Per-month queries grow by ~350 bytes per month of data (175 months in Nov 2026: one request would be ~62-69 KB). Over the proxy's 64 KB limit the proxy answers 413 and the page falls back to the portal API directly, uncached and slower; that is what made explorer redraws slow before they used `aliasedMany`. Every query with one block per period or value must use `aliasedMany` (80 blocks per request, ~30 KB, sent in parallel).

The chunk size is a trade-off, measured cold in Nov 2026: 15 blocks took ~130 ms, 80 blocks ~330-390 ms, plus a fixed ~50-60 ms per request. Smaller chunks (e.g. 40) might cut a first, uncached view from ~0.4 s to ~0.25 s, but the portal does the same total work, just more of it at once, on a shared service; and once cached (1 hour) every chunk answers in ~10-20 ms. Revisit if the data grows a lot (many more months or values) or uncached views get slow: try 40, measure, and watch for upstream errors or rate limiting.

## Arranger API quirks

- Aggregation fields are `data__<field>`; SQON field names are `data.<field>`.
- Dates filter as epoch milliseconds and only have stats and histogram, no buckets.
- Filters must be groups (`and`); `filter_by_term` needs a group; `op: 'not'` works.
- A few fields sit at the top of each record, not under `data`: `organization` (the study ID, e.g. `PHAC-NWMP`; the portal's own label for it is "Province"), `systemId`, `entityName`, `files`. They use the bare name in filters and aggregations; list any you filter on in `TOP_LEVEL_FIELDS` (`sqonField`, `aggField` in `public/js/api.js`).
- The offset window is 10,000 rows, so paging uses `searchAfter` with a total sort (date, then sample id).
- 1,000-row sorted pages take ~0.6 s; 5,000-row pages time out.
- Responses arrive uncompressed with no cache headers, which is why the proxy exists.
- `POST /download` (form field `params`: `{files: [{fileName, fileType: 'tsv', sqon, index: 'analysis', columns}]}`) streams a TSV of every matching record; there is no row limit unless the request sets one. Columns: `configs { table { columns } }`. An empty result is a 0-byte file.

## Testing

`npm test` runs `node --test "test/*.test.js"`; every Workers Build runs it first (`npm run build`).

| File | Covers |
|---|---|
| `test/rules.test.js` | `trimBrackets`, null terms, coordinates, viral rules, stats merging, date keys, `slug` |
| `test/viral.test.js` | LOESS against the old implementation, series and stats merging, record parsing, PMMoV ratio, build output tree and ids, chart spec, Compare sites link |
| `test/compare.test.js` | Compare sites: site labels, unit choice, scaling to the peak, chart spec |
| `test/waves.test.js` | Wave characteristics analysis: smoothers on known waves, wave detection, matching, coverage rule, page helpers, worked examples, glossary |
| `test/analysis.test.js` | Analyses: the span analysis' LOESS matches the dashboard's, its fallbacks, folds and one-SE rule; page helpers (zones, length bins, series names, sentences); every listed analysis has its page part and results |
| `test/ask.test.js` | Find samples: same values query in page and Worker, schema, prompt, request checks, Claude and Turnstile calls (fake fetch), matching, chips, SQON, IDs, suggestions, download request and parameters |
| `test/api.test.js` | Proxy and direct requests: who is asked, when, whose answer is used, the timeout; footer source text |
| `test/backup.test.js` | Backup numbers: what the build saves, when the pages use it, the notice |
| `test/docs.test.js` | Every relative link and backticked file path in `README.md`, `CLAUDE.md` and `docs/*.md` exists |
