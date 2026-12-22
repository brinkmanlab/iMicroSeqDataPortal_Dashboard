# Standard operating procedures

For people who are not developers. Type commands exactly as shown. How the system works: [ARCHITECTURE.md](ARCHITECTURE.md).

Jargon: **repo** = the project on GitHub; **branch** = a line of changes (we work on `dev`, the live site follows `main`); **pull request** = a request to move changes between branches; **Worker** = the Cloudflare program serving the site; **secret** = a key stored privately.

## 1. Setup

Once only.

1. **Access.** You need write access to the GitHub repo `bfjia/iMicroSeq_Dashboard`, a Cloudflare account that owns the Worker, and the CARTO map key (ask `<fill in: data portal contact>`).
2. **Install Node 24 and Git** from [nodejs.org](https://nodejs.org/) and [git-scm.com](https://git-scm.com/downloads) (macOS: `brew install node@24 git` also works). Open a terminal (Windows: Git Bash) and type `node --version`. It should start with `v24`.
3. **Download the project.** `git clone https://github.com/bfjia/iMicroSeq_Dashboard.git`, then `cd iMicroSeq_Dashboard`, then `git checkout dev`.
4. **Install its software.** `npm install`. No red errors should appear.
5. **Add the map key.** Create a file `.dev.vars` in the project folder with one line: `CARTO_API_KEY=<paste the key>`. It is never uploaded.
6. **First deploy:** section 3.

## 2. Run locally

1. `npm run dev`
2. Open `http://localhost:8787/` (At a Glance) or `http://localhost:8787/dashboard.html`.
3. Edit, save, refresh. Stop with Ctrl+C.

Viral loads stay empty until you run `npm run build:data` (about 10 minutes; ends with "Wrote ... files"). If the project is under `/mnt` in WSL, restart `npm run dev` after adding new files.

Find samples (on the home page) needs three more lines in `.dev.vars`: section 10, "Run it locally".

Before publishing run `npm test` (expect `fail 0`).

## 3. Deploy and publish

Cloudflare (Workers Builds) builds and deploys the site whenever `main` changes. Every Monday and Thursday at 08:30 UTC the Worker calls a deploy hook, which starts the same build, so viral data is refreshed. You do not deploy from your computer. This repo deploys the staging site `https://imicroseq-dashboard.bfjia.net`. Production: section 9.

A build runs `npm run build` (tests, then about 10 minutes of viral data), then `npx wrangler deploy --env=""`. If any step fails, nothing deploys and the site keeps the previous version.

### First deploy (once)

1. **Check the domain.** Cloudflare dashboard, account home: `bfjia.net` must be in the domain list of the account you will deploy to. If it is not, stop: that account cannot use the address.
2. **Connect the repo.**
   - Worker `imicroseq-dashboard` already exists: Workers & Pages, `imicroseq-dashboard`, Settings, Build, Connect.
   - It does not exist: Workers & Pages, Create, Import a repository. The project name must be exactly `imicroseq-dashboard` (the `name` in `wrangler.toml`).

   Then: sign in to GitHub and allow the Cloudflare app access to `bfjia/iMicroSeq_Dashboard`. Pick that repo and fill in:

   | Setting | Value |
   |---|---|
   | Branch | `main` |
   | Build command | `npm run build` |
   | Deploy command | `npx wrangler deploy --env=""` |
   | Builds for non-production branches | Off (each build costs about 15 build minutes) |

   Save (or Create and deploy).
3. **Watch the build.** The Worker, Deployments tab (build list). Running takes 10 to 15 minutes; success = live. Failed: section 7.
4. **Store the map key on the Worker.** Command line, in the project folder:
   1. `npx wrangler login`. A browser opens; click Allow. If none opens, copy the link it prints into a browser.
   2. `npx wrangler secret put CARTO_API_KEY --env=""`. Paste the key, press Enter. It should end with "Success". It works at once; no redeploy.

   Or on the website: the Worker, Settings, Variables and Secrets, Add. Type: Secret. Variable name: `CARTO_API_KEY`. Value: paste the key. Click Deploy. Later builds keep it.
5. **Set up the scheduled rebuild (Mondays and Thursdays).**
   1. The Worker, Settings, Build, Deploy Hooks, Create. Name `scheduled`, branch `main`. Copy the URL and keep it in your password manager; anyone with it can start a build.
   2. Store it like the map key, with the name `DEPLOY_HOOK_URL`: `npx wrangler secret put DEPLOY_HOOK_URL --env=""`, or the website method in step 4.
6. **Check the site.** Open `https://imicroseq-dashboard.bfjia.net` (the first time, the address can take a few minutes to start working). Hero numbers appear, the map shows streets, and the footer says "current data is from <today>". The next morning the date should move on by itself.
7. **If you used GitHub Actions before:** delete the GitHub secrets `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` (repo, Settings, Secrets and variables, Actions), then delete that token in Cloudflare (My Profile, API Tokens).

### Publish a change

1. `git add -A`, `git commit -m "Describe the change"`, `git push origin dev`.
2. GitHub: Pull requests, New pull request, base `main`, compare `dev`, Create pull request.
3. After review: Merge pull request, Confirm merge.
4. The build starts by itself (the Worker, Deployments tab). 10 to 15 minutes; success = live.
5. Check the site: the footer shows when live data was fetched and "current data is from <today>" for viral loads.

Deploy without a change: `curl -X POST "<deploy hook URL>"` (from step 5), or retry the latest build in the build list.

Roll back: the Worker, Deployments, pick an earlier version, Rollback. This lasts until the next build (the next merge, or the next Monday or Thursday), so also revert the change: open the merged PR on GitHub, click Revert, merge the new PR.

Emergency only, if Cloudflare builds are down: `npm run cf:deploy` from your computer (after `npx wrangler login`) tests, builds and deploys staging in about 10 minutes.

## 4. Using the dashboard

Proof of concept for demonstration only. Not for scientific interpretation. Check numbers against the [data portal](https://imicroseq-dataportal.ca/).

**Freshness.** All panels except viral loads are live, cached up to 1 hour. Viral loads are rebuilt Mondays and Thursdays, and whenever `main` changes. The footer shows both dates, and whether the page is live or a cached copy. If the data portal is down, the home page and Sample breakdown show numbers saved by the last build, with a red line under the title giving their date.

**Share a view.** Set the controls, copy the browser address.

**See the records behind a number.** Click a bar or point (tap twice on a phone) to open those samples in the data portal in a new tab. Data tables have a "Data portal" column with the same links. Viral load points open the RT-PCR samples at that place on that date with the organism, gene and unit chosen.

| Panel | Shows and controls | Notes |
|---|---|---|
| Hero cards (At a Glance) | Samples, sites (with how many are active: sampled in the last 12 months, the blue dot as on the map), recent samples (collected in the last 12 months), organisms, data sources, latest sample | "Not Provided", "Not Applicable" and blank are not counted. |
| Sample Coverage | One circle per location (sites at the same spot share one), size = samples, blue = active (sampled in the last 12 months), gray = historical. Hover for details, click for links: viral loads (sites with 10+ samples) and the site's records on the data portal | Sites without GPS sit at their province capital. Samples with no site are not shown. Click the map once to enable scroll zoom. |
| Environmental Sites | One bar split by site type, share in the legend | Top 8 plus "Other". |
| Samples Captured Over Time | Total samples to date (Cumulative, the default) or samples per month by organism (Monthly) | Monthly: up to 7 organisms coloured, rest "Other" (gray). |
| Viral loads | On a wide screen (1100 px and up) the choices sit in a column beside the chart, and the chart is as tall as that column (never taller than the window), so both are in view together; narrower screens stack them. The button at the end of the choices opens Compare sites with the same organism and dates, at Gene Target All ("Compare this site with others" when one site is chosen: it comes first, then the usual sites). Province, City, Site ("(historic)" = no RT-PCR viral load data in the last 12 months), Organism, Gene Target, Measurement Unit (every site is listed whatever the unit). A province, city or site choice that ends on City or Site All sets everything below it to All and the unit to C/ml; choosing one site keeps the gene and unit if the site has them, else it switches to the site's unit with the most dates; a new organism starts at Gene Target All; From and To dates (kept when you change the other choices, so the dates on the chart only move when you move them; with no data between them, the chart shows the last 12 months of data instead, and the page says which dates have data); presets 3m, 6m, 12m, All (counted back from the latest data point of what is shown); switches: line, full-series LOESS, log scale; LOESS span (0.05 to 1; default 0.2 for one site, 0.1 when several sites are combined; back to the default whenever you change Province, City or Site) | RT-PCR only. Dots are the mean per date with error bars (SEM); the solid gray line is a smoothed trend. Default: Alberta, Influenza A virus, last 12 months. "All" combines data without correcting for differences between labs. PMMoV normalisation awaits scientific sign-off, so it has no switch: add `norm_pmmov=1` to the address to see it (data only for Ontario). |
| Sample breakdown | X axis and Segment By dropdowns, swap button, Count or Percent | Max 7 segments plus "Other". |
| Data quality checks (for data stewards) | Own page, not in the main menu. Interactive Dashboard footer: Show data quality checks (or open `/qa`) | Nine checks; most have dropdowns that work on any portal field, and the address keeps your choices so a view can be shared. The bar at the top limits every check to one collecting organisation (except viral measurement values, which come from the scheduled build). Metadata completeness (key or all fields; required fields marked); completeness by group (which organisation, province, etc. leaves a field out; heatmap for all key fields); latest sample by group (orange = none in 12 months); field profile (most common values, "not provided" terms, value patterns such as `9.9 A` next to `9.9`, spellings; number and date fields show a histogram and range); field over time (when a value, unit or habit changed); one value per item (e.g. a site with two latitudes); values written more than one way; sites without usable coordinates; viral measurement values that are not plotted (from the scheduled build). Report problems to the data portal team; fix them at the source, not here. Hidden, not protected: anyone can open it. |
| Compare sites | Own page: the Compare button under the viral loads choices, or open `/compare` | Viral load trends at up to 15 sites on one chart (sites 9 to 15 are dashed lines in the first 8 colours). The chosen sites sit on top of the chart (past three rows of sites, that strip scrolls; the legend lists them all). Organism, Gene Target (All unless you pick one; a new organism goes back to All), Add a site (× on a site removes it; "(historic)" = no RT-PCR viral load data in the last 12 months); From and To dates and presets 3m, 6m, 12m, All (as on viral loads: dates stay when you add or remove sites); switches: % of each site's peak (on), data points, full-series LOESS, log scale; LOESS span. Each line is a site's trend divided by its own peak in the date range, so sites with different units and levels can be compared; it shows timing and shape, not which site has more virus. Click a site in the legend to highlight it. The address keeps the choices. |
| Analyses | Own page, not in the main menu: open `/analysis` | Studies run by hand on a frozen copy of the data, each with the date of that copy; they are not refreshed with the dashboard. The first card is the wave characteristics analysis: which smoothing recovers when waves start, peak and end, and fairly between sites. The second: which LOESS span the viral load charts should use. Short answers at the top; "Span X or Y at my site?" (pick an organism and a series: spans in the shaded range predict unseen data equally well there, so there is no objective reason to prefer one); results across all series; why a span acts like a different length of time at a new site than at an old one; peaks and the latest weeks; other smoothers; how it was measured, with every series' results as a CSV. The address keeps the series chosen. |
| Find samples (proof of concept) | At a Glance, after Samples Captured Over Time (`/#ask`) | Type what you want ("SARS-CoV-2 samples from the Banff site in Alberta"). Each filter appears as a chip under Filters applied (× removes it, the count updates); messages for searches that find nothing are red. "Explore in the data portal ↗" opens the matching samples; the "Download N samples (TSV)" link under it saves all of them with every column (study ID first), with no 22K limit. Downloads take about a second per 1,000 samples (all samples: about 4 minutes, 630 MB) and carry on in the browser's downloads list; they pass the same bot check. Words with no match say so and offer what the portal has under Suggested filters (click to add). It only builds filters: chat and analysis questions are turned away. Questions go to Anthropic's Claude and stay in the Worker's logs for up to 7 days. Setup and costs: section 10. |

## 5. Maintain

Monthly:

1. The Worker, Deployments tab: recent builds succeeded, one per night.
2. Footer: the viral loads date is within a day or two.
3. Cloudflare, Workers & Pages, the Worker, Metrics: requests well under 100,000 per day.
4. Build minutes (account billing or usage page): well under 3,000 per month (expect about 500).

Every three months: `npm install -D wrangler@latest`, `npm test`, publish (section 3). Check the pinned chart library versions in `public/index.html`, `public/dashboard.html`, `public/qa.html`, `public/compare.html` and `public/analysis.html`.

Rerun an analysis (only when wanted: results are meant to stay frozen). LOESS span, on a computer with the project set up (section 1):

1. `npm run build:data` if `public/data/viral/` is missing or older than wanted.
2. `node analysis/loess-span/snapshot.mjs` (freezes today's data in `analysis/loess-span/snapshot/`).
3. `node analysis/loess-span/run.mjs` (a few minutes). It rewrites `public/analysis/loess-span/results.json`, `public/analysis/loess-span/series.csv` and the date in `public/analysis/index.json`. Then `node analysis/loess-span/peaks.mjs` (seconds) rewrites `public/analysis/loess-span/peaks.json`, the check against clinical peaks.
4. `node analysis/wave-characteristics/run.mjs` (about 2 minutes) redoes the wave characteristics analysis on the newest snapshot, and `node analysis/wave-characteristics/swarm/confirm.mjs` (about 9 minutes) its further methods and checks. Update the numbers in [analysis/wave-characteristics/README.md](../analysis/wave-characteristics/README.md).
5. Update the numbers in [analysis/loess-span/README.md](../analysis/loess-span/README.md), check `/analysis` locally (section 2), `npm test`, publish (section 3).

Rotate a key: map key, get a new one from CARTO, run `npx wrangler secret put CARTO_API_KEY --env=""`, update `.dev.vars`. Deploy hook: delete it (Settings, Build, Deploy Hooks), create a new one, store it again (section 3, first deploy, step 5).

If the portal adds or renames fields: update the names in `public/js/config.js` (section 6), preview, publish.

## 6. Common changes

In `public/js/config.js`. Then preview (section 2), `npm test`, publish (section 3). Field names must match the portal exactly.

| Change | Before, after |
|---|---|
| Add an explorer field | Add `host_age: 'Host age',` to `EXPLORER_FIELDS` |
| Rename a label | `organism: 'Organism',` becomes `organism: 'Species',` |
| Active-site window (map colours, the Sites hero card's active count, and "(historic)" in the viral loads Site menu and Compare sites' Add a site) | `ACTIVE_DAYS = 365;` becomes `180` |
| Colours | Edit hex codes in `PALETTE` (max 8, check colour-blind separation) |
| Named segments | `EXPLORER_TOP_N = 7;` becomes `5` (max 7) |
| Completeness field | Add `host_age: 'Host age',` to `COMPLETENESS_FIELDS` (and to `REQUIRED_FIELDS` if the specification requires it) |
| Spelling check field | Add `geo_loc_name_county: 'County',` to `QA_NAME_FIELDS` |
| QA "Group by" choice | Add `geo_loc_name_city: 'City',` to `QA_GROUP_FIELDS` |
| QA page-wide filter field | `QA_FILTER_FIELD = 'sample_collected_by_organisation_name';` becomes `'geo_loc_name_state_province_territory'` |
| QA field shown first | Change a value in `QA_DEFAULTS`, e.g. `profile: 'geo_loc_name_site',` |
| Compare sites: sites shown first | Edit the site names in `COMPARE_SITES` |
| Another "no value" term | Add `'Unknown',` to `NULL_TERMS` |
| Find samples: a field Claude can filter on (a few dozen values at most) | Add `host_age: 'Host age',` to `ASK_FIELDS` |
| Find samples: model | `ASK_MODEL = 'claude-haiku-5-5';` (other models cost 20 to 40 times more; run `node scripts/ask-check.mjs` after any change) |

## 7. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Map blank, tiles 503 | `CARTO_API_KEY` missing on the Worker | `npx wrangler secret put CARTO_API_KEY --env=""` |
| Production only: pages slow, no footer date, `/api/graphql` 522 | Portal API rule missing in the `imicroseq-dataportal.ca` zone | Section 9, step 6 |
| Panel says "Could not load this from the data portal" | Portal API down, or ad blocker | Disable ad blockers, click Try again, check the portal |
| Red line under the title: "Data portal unreachable. Showing numbers from …" | Portal API down, or no answer within 20 seconds; the page shows the numbers saved by the last build | Check the portal. Reload the page once it is back. New builds fail until then; the site keeps the last good data. |
| Viral data is old, no build on Monday or Thursday | `DEPLOY_HOOK_URL` missing or the hook was deleted | The Worker, Logs: look for "DEPLOY_HOOK_URL secret is not set" or "Deploy hook failed". Redo section 3, first deploy, step 5 |
| Viral data is old, builds failing | See the build log | The Worker, Deployments, open the failed build, read the last red lines |
| Build log ends in "Build was timed out" | Portal API slow; builds stop at 20 minutes | Retry later. If it keeps happening, send the log to the developer. The site keeps the last good data. |
| Build fails in `build-backup` or `build-viral-loads` | Portal API changed, or row count mismatch | Retry once. If it repeats, send the log to the developer. The site keeps the last good data. |
| Build fails at the deploy step | Worker name or domain | The Worker name must equal `name` in `wrangler.toml`; `bfjia.net` must be in this Cloudflare account |
| Numbers look odd | Data issue | Compare with the [data portal](https://portal-ui.imicroseq-dataportal.ca/explorer/environmental) |
| Find samples says "unavailable" | A secret is missing, the key was deleted, or this month's $5 is spent | The Worker, Logs, search `ask`: `not_configured` = a secret is missing (section 10, step 3); `claude_error` with "usage limits" = the spend limit was reached (raise it or wait for next month); with "authentication" = the key is wrong or deleted (section 10, step 1); with "rate limit you configured" = `ASK_MODEL` is a model blocked in the workspace (section 10, step 1.5) |
| Find samples says "Couldn't confirm you're not a bot" | Turnstile keys don't belong to the widget, or the site's address is not on the widget | Section 10, steps 2 and 3. Logs show `turnstile_failed` |
| Find samples download says "Couldn't reach the data portal" | The portal's download is down or slow | Try again later; Logs show `portal_error` with the reason |
| Find samples says "Too many questions at once" | The rate limit rule (section 10, step 4) | Wait 10 seconds |
| Local 404 on a new file | Server started before the file existed | Ctrl+C, `npm run dev` |

## 8. Handover

| Access | Where |
|---|---|
| GitHub repo admin | Repo, Settings, Collaborators |
| Cloudflare account member | Cloudflare, Manage Account, Members |
| CARTO key | `<fill in: who owns the CARTO account>` |
| Cloudflare app on GitHub | GitHub, Settings, Applications, Cloudflare Workers and Pages: which repos it can read |
| Secrets | `CARTO_API_KEY`, `DEPLOY_HOOK_URL`, `ANTHROPIC_API_KEY`, `TURNSTILE_SECRET_KEY`, `TURNSTILE_SITE_KEY` (all on the Worker). Rotate when someone leaves (sections 5 and 10). |
| Claude Console (Anthropic) | Organization members, at `https://platform.claude.com`; the workspace `imicroseq` holds the Find samples key and its spend limit |

Contacts: data portal `<fill in: data portal contact>`; Cloudflare account owner `<fill in>`; key rotation `<fill in>`.

## 9. Move to production

Production is a separate repo; you open a pull request from this repo into it. Never deploy with `--env production` from this repo.

1. If the repos share no history: `git remote add prod <fill in: production repo URL>`, then `git push prod dev`.
2. Open a pull request into the production repo's `main` and merge it. Nothing deploys yet.
3. In the Cloudflare account that owns `imicroseq-dataportal.ca`: Workers & Pages, `dashboard-imicroseq-dataportal-ca`, Settings, Build, Connect. Same settings as section 3, step 2, except: the production repo, and deploy command `npx wrangler deploy --env production`. The first build starts the cutover.
4. Map key, if the Worker has none yet: `npx wrangler secret put CARTO_API_KEY --env production`.
5. Scheduled rebuild: create a deploy hook on that Worker (section 3, step 5), then `npx wrangler secret put DEPLOY_HOOK_URL --env production`.
6. Portal API rule. The production Worker is in the same Cloudflare zone as the portal API, so without this rule every data request fails with 522 after ~40 s and pages load slowly, with no footer date. In the `imicroseq-dataportal.ca` zone: Rules, Overview, Create rule, Configuration Rule.
   - Name: `Arranger API: Strict SSL`
   - Custom filter expression: `(http.host eq "arranger-environmental.imicroseq-dataportal.ca")`
   - Then: SSL, Add, **Strict** (not Full, not "SSL-Only Origin Pull")
   - Deploy. If warned the record is not proxied, click "Ignore and deploy rule anyway". The rule does not affect the portal itself.

   Test (run twice; expect `200` with `x-cache: MISS`, then `x-cache: HIT`):
   ```bash
   curl -s -D - -o /dev/null -X POST -H 'Content-Type: application/json' \
     --data '{"query":"{ analysis { hits { total } } }"}' \
     https://dashboard.imicroseq-dataportal.ca/api/graphql | grep -iE '^(HTTP|x-cache)'
   ```
7. Check `https://dashboard.imicroseq-dataportal.ca`: pages load, footer dates current, map shows tiles.
8. In the production repo update the live links in `README.md` and `CLAUDE.md`, and `HELP_URL` in `public/js/config.js`. Publish.
9. Optional: disconnect or delete the staging Worker `imicroseq-dashboard` to save build minutes (both Workers share the account's 3,000 if they are in the same account).

## 10. Find samples (Claude, home page)

Find samples, on the home page (`/#ask`), turns a question into portal filters with Claude Haiku (Anthropic), through the Worker. Proof of concept. It needs an Anthropic key, a Cloudflare bot check (Turnstile) and a rate limit rule. Until they are set, Find samples says "unavailable" and nothing else on the site changes.

Cost (measured Dec 2026): about $0.00015 per question when questions come within 5 minutes of each other, about $0.0009 otherwise; $5 is at least 5,000 questions. The Anthropic spend limit ($5 a month) is the hard cap: at the limit the page says "unavailable" until the next month.

### Set up (once per Worker)

1. **Anthropic key with a spend limit.**
   1. Sign in to the Claude Console at `https://platform.claude.com/login` (the organization needs billing set up: credits or a payment method). Only an organization admin can create workspaces.
   2. Open `https://platform.claude.com/settings/workspaces`, click Create workspace, name it `imicroseq`, click Create workspace.
   3. Monthly spend limit of `5` (USD). Open `https://platform.claude.com/settings/spend-limits`, under Workspace limits pick `imicroseq` in the dropdown, click Set limit next to Monthly spend limit. If that page has no workspace dropdown: on the Workspaces page click `imicroseq`, then Spend limits in the panel that opens, then Change limit under Monthly limit.
   4. Open `https://platform.claude.com/settings/keys`, pick `imicroseq` in the Workspace dropdown first (a key can't be moved to another workspace later), click Create key, name it `imicroseq-dashboard-staging`, click Create key. Copy the key (it starts with `sk-ant-` and is shown only once) into your password manager.
   5. Only Haiku: open `https://platform.claude.com/usage/limits`, pick `imicroseq` in the Workspace dropdown, click Edit next to each model except Claude Haiku 5.5 and set its input tokens per minute to `0`. Any other model then refuses this key (the Worker logs `claude_error` with "rate limit you configured"), so a leaked key or a changed `ASK_MODEL` can only ever run Haiku.
2. **Bot check (Turnstile).**
   1. Cloudflare dashboard, account home, Turnstile (left menu; it may be under Application security), Add widget.
   2. Widget name `imicroseq-ask`. Hostnames: add `imicroseq-dashboard.bfjia.net` and `dashboard.imicroseq-dataportal.ca`. Widget mode: **Managed**. Pre-clearance: No. Create.
   3. Copy the **Site Key** and the **Secret Key**.
3. **Store the three values on the Worker.** Command line, in the project folder, after `npx wrangler login`. Paste the value when asked, press Enter; each ends with "Success" and works at once, no redeploy:
   1. `npx wrangler secret put ANTHROPIC_API_KEY --env=""` (the Anthropic key)
   2. `npx wrangler secret put TURNSTILE_SECRET_KEY --env=""` (the Turnstile Secret Key)
   3. `npx wrangler secret put TURNSTILE_SITE_KEY --env=""` (the Turnstile Site Key; it is public, but stored like the others so deploys keep it)

   Or on the website: the Worker, Settings, Variables and Secrets, Add, Type Secret (as in section 3, step 4).
4. **Rate limit rule** (stops one address sending many questions, before the Worker runs).
   1. Cloudflare dashboard, the `bfjia.net` domain, Security, WAF (newer dashboard: Security rules), Rate limiting rules, Create rule.
   2. Rule name `ask rate limit`. If incoming requests match: Field `URI Path`, Operator `equals`, Value `/api/ask`. With the same characteristics: IP. When rate exceeds: `5` requests per `10 seconds`. Then take action: Block, for `10 seconds`. Deploy.

   The free plan allows one rate limiting rule per domain.
5. **Check** (after the change is live on staging, section 3). Open `https://imicroseq-dashboard.bfjia.net/#ask` and ask "SARS-CoV-2 samples from the Banff site in Alberta". Chips, a sample count and "Explore in the data portal ↗" appear. Then the Worker, Logs: a line with `"ask"` and `"outcome":"ok"`.

Production (section 9): repeat step 1.4 (a second key named `imicroseq-dashboard-production`, same workspace, limits and model block), step 3 with `--env production`, and step 4 in the `imicroseq-dataportal.ca` domain. The Turnstile widget already lists the production address.

The download uses the same Turnstile keys; it needs no extra setup and no Claude calls (it costs nothing).

### Run it locally

Add three lines to `.dev.vars`, then restart `npm run dev` and open `http://localhost:8787/#ask`:

```
ANTHROPIC_API_KEY=<the Anthropic key>
TURNSTILE_SITE_KEY=1x00000000000000000000BB
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
```

The two Turnstile values are Cloudflare's public test keys (always pass, nothing shown). Local questions use the same Anthropic key and spend limit.

**Live check** (about $0.004 per run; the same questions are free again the rest of the day): with `npm run dev` running, `node scripts/ask-check.mjs`. It prints each question, Claude's answer, what the page shows, and "N of 32 met the expectation". Run it after changing `ASK_FIELDS`, `ASK_MODEL` or the prompt in `cf-worker/ask.ts`.

### Watch, change, turn off

- **Downloads:** the Worker, Logs, search `download`: the filter and `outcome` (ok, turnstile_failed, portal_error).
- **Questions asked:** the Worker, Logs, search `ask`. One line per question: the question, `outcome`, Claude's `answer`, tokens `in` and `out`. Kept 7 days. `cached` = answered from the cache (free).
- **Spend:** the Claude Console's usage and cost pages, for the workspace `imicroseq`. Expect cents per month.
- **Turn it off at once:** `https://platform.claude.com/settings/keys`, Workspace `imicroseq`, disable or delete the key. The page says "unavailable"; the rest of the site is unaffected. To turn it back on: a new key, step 1.4 and step 3.1.
- **Rotate the key:** create a new key (step 1.4), store it (step 3.1), then delete the old key.
- **Remove it entirely:** delete the Find samples section (`id="ask"`) and the `public/js/ask.js` script line from `public/index.html` and publish (section 3); delete the secrets (`npx wrangler secret delete ANTHROPIC_API_KEY --env=""`, and the same for `TURNSTILE_SECRET_KEY` and `TURNSTILE_SITE_KEY`); delete the rate limit rule, the Turnstile widget and the Anthropic key.
