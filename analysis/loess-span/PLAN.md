# Analysis plan: objective selection of the LOESS span

Status: pre-specified plan, approved by j before the analysis was built. The wording was tightened on 2026-12-21; content and decisions are unchanged. Deviations from the plan are listed at the end.

## Rationale

Spans have been chosen by visual judgement of peaks at individual sites. This analysis replaced that judgement with one criterion: prediction error on data withheld from the fit. A span that is too small fits noise and predicts withheld data poorly. A span that is too large flattens real peaks and also predicts poorly. LOESS was to be retained unless an alternative smoother improved on it by a margin fixed in advance (step 6).

## Data (snapshot of 2026-11-15)

- 720 series (site × organism × gene × unit) with ≥30 dates; median 200 dates over about 2 years.
- 44% of series had ≥2 replicate values on the same date. These provide an independent estimate of noise.
- **The span is a fraction of observations, not a duration.** At the default 0.2 on a full series, each local fit covered a median of about 155 d (range 27–437 d), depending on how long the site had reported. The same span therefore yields a different curve at a new site than at an established one, and changes when Full-series LOESS is switched off. This was considered a likely source of disagreement about spans and was tested directly (step 4).

## Methods

1. **Freeze the data.** Copy `public/data/viral/site/` into a dated snapshot for reproducibility. Use the per-date means plotted by the dashboard, on the linear and log scales.
2. **Blocked cross-validation.** For each series and each span from 0.05 to 1, withhold contiguous 2-week blocks, fit the dashboard's `loess()` to the remainder, and compute the error on the withheld blocks. Blocks rather than single points, because adjacent days are correlated and leave-one-out validation favours undersmoothing. Repeat with replicate splitting where replicates exist (fit on one replicate, score on another). Report the GCV and AICc spans for reference.
3. **Equivalence interval.** For each series, spans with error within 1 SE of the minimum are equivalent (one-standard-error rule). Where two spans are both in this interval, neither is preferred, and the page states so.
4. **Fraction against fixed window.** Repeat step 2 with the window set in days (for example 14–180 d). If the optimal window in days is more stable across sites than the optimal fraction, recommend a fixed window (a change to `withTrend`, deferred to a separate decision).
5. **Peaks and end-point behaviour.**
   - Peaks: simulate seasonal curves with known peaks, add noise resampled from the observed residuals, and measure peak-date and peak-height error for each span.
   - End point: measure the change in the fitted value at a date after 2–4 further weeks of data.
6. **Benchmarks.** On the same folds, compare:
   - LOESS degree 2 (current);
   - LOESS degree 1;
   - robust LOESS;
   - LOESS on the log scale;
   - a penalized spline with automatic smoothing;
   - a 7-day rolling mean.

   **Replacement criterion:** ≥10% lower cross-validated error in a majority of series, without loss of peak accuracy. Otherwise LOESS is retained and the result reported.
7. **Recommendation.** Report:
   - one global default each for single sites and combined series;
   - the per-series equivalence intervals;
   - whether the default should depend on series length or organism.

## Outputs

- `analysis/loess-span/`: run script, frozen snapshot, this plan, and a README with methods and reproduction steps. Run by hand, never during deployment.
- `public/analysis/loess-span/results.json` (and CSV): precomputed results, committed as static files. No change to the Workers build.
- `public/analysis.html` and `public/js/analysis.js` at `/analysis`: a list of analyses, starting with this one. The page shows:
  - the recommendation;
  - error against span with the equivalence interval;
  - a series selector;
  - the span-versus-duration result;
  - the benchmark table.

  It uses the same header, footer and disclaimers as the other pages, vanilla JS and no new dependencies.
- Tests for the page's data loading, and updated documentation (`docs/ARCHITECTURE.md`, `docs/SOP.md`, `CLAUDE.md` layout table).

No commit or push without j's approval.

## Decisions (open questions at approval, with outcomes)

1. **Language of the run script.** Node, reusing the dashboard's `loess()` so results match what is drawn; the spline and rolling mean are in plain JS. (Alternative considered: R with `loess` and `mgcv`.) *Outcome: Node.*
2. **Page visibility.** In the top menu, or unlinked like `/beta` until reviewed. *Outcome: unlinked.*
3. **Scope.** All series, or only SARS-CoV-2, influenza A and B and RSV (PMMoV excluded as a normaliser). *Outcome: all series, filterable by organism.*

## Deviations from the plan

Recorded after the analysis was run. None changed a pre-specified setting.

1. **Series analysed.** 829 series were analysed rather than the 720 counted at planning. They comprised 710 single-site series, after an added requirement of ≥10 non-zero values, and 119 city or province aggregates, which the dashboard also draws.
2. **Block-size sensitivity (added).** The recommended span was recomputed with 1-, 7- and 28-day blocks, and each choice was evaluated in the simulation. The primary analysis kept 14-day blocks.
3. **Bootstrap test of the default (added).** Where the recommended span differed from the current default, a paired bootstrap over series (2,000 resamples) tested the difference in the proportion of series within 1 SE. A difference whose 95% CI included 0 was treated as a tie, and the default was retained.
4. **Robust LOESS correction.** Local fits in which all robustness weights were 0 returned NaN. These were stored as null and read back as 0, which made robust LOESS appear to meet the criterion. `lib.mjs` was corrected (fallback to a fit without robustness weights, then to the neighbour mean), and the analysis was rerun. Robust LOESS then had a median error 7% (single site) and 10% (combined) higher than LOESS, and did not meet the criterion. The headline results were unchanged.
5. **Clinical comparison (added).** Wastewater peaks were compared with provincial laboratory test-positivity peaks ([PEAKS.md](PEAKS.md)). After the first results, the primary outcome was changed from the median absolute offset to the consistency (MAD) of the offset, because wastewater is expected to lead clinical data. One interim rule (excluding spans with >10% of pairs lacking a local maximum) was set after the data were seen. It was replaced by a threshold-free rule.
6. **12-month display window (added).** After the viral load chart was changed on 2026-12-21 to fit only the visible date range by default (Full-series LOESS off), the cross-validation and the clinical comparison were repeated on fits restricted to 365-day windows ([run-window.mjs](run-window.mjs)), at j's request. Settings were those of the main analysis; the bootstrap resampled series rather than windows. The by-season breakdown of the clinical comparison was added after the influenza A result was seen.
