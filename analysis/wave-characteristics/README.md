# Recovery of epidemic wave characteristics from wastewater viral load series

Plan and deviations: [PLAN.md](PLAN.md). Results page: `/analysis`. All figures on the page are read from `public/analysis/wave-characteristics/results.json`. This analysis reassesses the span selection in [../loess-span/README.md](../loess-span/README.md) for a different use: extraction of wave characteristics for comparison between sites.

## Abstract

**Background.** Trend lines on the dashboard are fitted by LOESS with a span chosen by prediction error. Whether they recover the timing of epidemic waves had not been established.

**Objective.** To assess whether LOESS and its default spans recover the onset, peak date, height and duration of epidemic waves accurately, and comparably between sites.

**Methods.** Ten smoothers were tuned on simulated series with known waves at 118 sites and evaluated at 119 other sites (5,020 simulated series; SARS-CoV-2, influenza A, influenza B, RSV). The primary outcome was wave timing error (GOSPA metric, cut-off 42 d): the absolute peak-date error of matched waves plus 21 d per missed or false wave, per true wave. Repeatability, a negative control (PMMoV) and agreement with clinical peaks were assessed in observed series. A further 71 methods were screened by automated agents ([swarm/](swarm/)).

**Results.**

- **Default spans.** Wave timing error was 17.4 d at span 0.2, 18.7 d at 0.15 and 22.2 d at 0.1, against 21 d if no wave were detected.
- **Best LOESS.** A 196-day window on log-transformed concentrations gave 14.9 d (ratio to span 0.2: 0.86, 95% CI 0.84–0.88) and met the pre-specified replacement criterion.
- **Alternatives.** The REML penalized spline had the lowest error (14.1 d; ratio to the best LOESS 0.95, 95% CI 0.93–0.97), which did not reach the required 10% reduction. Weekly instead of denser sampling shifted its onset estimates by −5.1 d.
- **Further methods.** Of 71 methods, 51 were discarded on screening. None of the remaining 20 met the 10% criterion on new simulated series (best: Gaussian process, ratio to the best LOESS 0.94, 95% CI 0.93–0.95).
- **Robustness.** With waves that were Gaussian on the original scale, the error of span 0.2 was 1.55 times that of the best LOESS (95% CI 1.43–1.66). In noise-only series, the best LOESS detected 0.46 waves per year, span 0.2 0.30 and the REML spline 0.02. A tenfold increase in wave height changed LOESS onset by +5.6 d and duration by −10.9 d, but peak date by 0.1 d.
- **Peak date.** The SD of peak-date error was 12.0–15.3 d for all methods.
- **Comparability.** Under span 0.2, observed wave duration was correlated with record length (Spearman ρ = 0.79, 95% CI 0.72–0.83, n = 561 site-seasons), against 0.17 (0.07–0.27, n = 540) with the fixed window.
- **Sample size.** Split-half reliability of the seasonal peak date was 0.79 (95% CI 0.68–0.87). About 109 sites are required to detect a correlation of 0.3 in one season; 82–87 were available per seasonal virus.

**Conclusions.** LOESS was retained, but the default spans are not suitable for extracting wave characteristics. A fixed 196-day window on the log scale is recommended for that purpose, with peak date as the primary timing outcome. The dashboard was not changed.

## Reproduction

```bash
node analysis/wave-characteristics/run.mjs           # about 2 minutes; newest loess-span snapshot
node analysis/wave-characteristics/run.mjs --reuse   # keep the tuning stage (raw/), about 20 s
node analysis/wave-characteristics/examples.mjs      # seconds; worked examples on the page (after run.mjs)
node analysis/wave-characteristics/swarm/confirm.mjs # about 9 minutes; further methods and robustness checks
```

Random numbers are seeded, so results repeat exactly. After a rerun, update the figures above. The page reads its figures from the results file.

## Files

| Path | Content |
|---|---|
| [PLAN.md](PLAN.md) | Plan, definitions, decision rule and deviations |
| [lib.mjs](lib.mjs) | Smoothers, wave detection, matching (tests: [test/waves.test.js](../../test/waves.test.js)) |
| [sim.mjs](sim.mjs) | Simulated series |
| [run.mjs](run.mjs) | Full run and statistics |
| [examples.mjs](examples.mjs) | Worked examples: real influenza A and SARS-CoV-2 series, with the waves found under span 0.2 and the fixed window, on full and 12-month records |
| [swarm/confirm.mjs](swarm/confirm.mjs) | Confirmation of the screened methods on new series, and robustness checks |
| [swarm/cull.json](swarm/cull.json) | Scores of all 71 methods and four references on the tuning (`data`) and screening (`gate`) sets |
| `swarm/survivors/` | The 20 methods that passed screening, as written by the agents |
| `raw/` | Cached tuning stage |

## Limitations

- The primary outcome depends on the simulated wave shapes, noise and penalty for missed waves.
- Waves within 28 d of either end of a record were excluded from the primary outcome. At most 22% (LOESS 4%) of waves that peaked in the last 28 d were detected.
- Screened methods were implemented automatically with a limited tuning budget; a discarded method may perform better in another implementation.
- Some settings were added after a first run in which the evaluation sites had been scored (PLAN.md, deviations 1–3).
- City and province aggregates were not simulated.
- Approximate intervals of the peak date from the REML spline covered the true date in 83% of waves, not 95%.

## Recommendations

1. Wave characteristics should be extracted with degree 2 LOESS on log-transformed concentrations and a fixed 196-day window, identical for all sites, viruses and seasons.
2. Waves should be defined by a prominence of at least 2-fold and a height ≥10% of the series maximum.
3. Peak date should be the primary timing outcome; onset and duration should be adjusted for wave height.
4. Waves within 28 d of either end of a record, or near sampling gaps >21 d, should be excluded.
5. Waves in series without a clear seasonal pattern should be confirmed with the REML spline.
6. Socioeconomic analyses should adjust for record length, sampling frequency, wave height, noise and laboratory, stratify by virus, season and province, and combine several seasons.
7. The analysis should be repeated with a density-weighted spline, and with permuted socioeconomic values as a negative control.
8. The dashboard's default spans should be reviewed if chart trend lines are to be used to date waves.

References are listed on the results page.
