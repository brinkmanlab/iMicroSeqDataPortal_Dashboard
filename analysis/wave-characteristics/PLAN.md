# Analysis plan: recovery of wave characteristics from wastewater viral load series

Status: written on 2026-12-21, before any method in this analysis was scored. Deviations are listed at the end.

## Rationale

The previous analysis ([../loess-span/README.md](../loess-span/README.md)) selected LOESS spans by cross-validated prediction error. The intended use is different: to extract wave characteristics (onset, peak date, height, duration) at each site and relate them to socioeconomic factors. The following limitations were identified on review.

1. **Criterion.** Squared error on withheld concentrations does not measure the accuracy of peak or onset dates. On the original scale it is dominated by the largest wave.
2. **Discrimination.** The one-standard-error rule counts a span as adequate whenever the data are too noisy to reject it (median interval width 0.75).
3. **Detection not scored.** The simulation searched for a maximum within ±45 d of the known peak. Missed waves and false waves were not counted.
4. **Circularity.** Simulated noise was estimated from the residuals of the LOESS fit under evaluation, and simulated waves were symmetric Gaussian curves.
5. **Comparability not assessed.** A span is a proportion of observations, so its duration varies with record length. Error that depends on sampling frequency or record length would confound comparisons between sites.
6. **Non-detects.** In influenza and RSV series, a large proportion of values is a constant at or below the detection limit (median 27–62% of dates). This was not considered.

## Definitions

- **Wave.** A local maximum of the smoothed curve with topographic prominence of at least *P*-fold on both sides and height ≥10% of the curve's maximum.
- **Peak date.** Date of the maximum.
- **Onset and end.** Last date before, and first date after, the peak at which the curve crosses a given fraction (25% or 50%) of the rise from the adjacent trough to the peak. Duration is the interval between the 50% crossings. The mid-wave date is their midpoint.
- **True wave (simulation).** The same definition applied to the noise-free curve with *P* = 2, if no gap between samples exceeded 21 d within ±28 d of the peak and the peak was ≥28 d from either end of the record. Waves not meeting the coverage rule were neither rewarded nor penalized.

## Methods compared

| Code | Smoother | Setting |
|---|---|---|
| `span` | LOESS, degree 2, original scale (dashboard) | span 0.05–0.5 |
| `win` | As above, fixed window | 21–168 d |
| `logwin` | LOESS, degree 2, on log(*y* + *c*), fixed window | 21–168 d |
| `logwin1` | LOESS, degree 1, on log(*y* + *c*), fixed window | 21–168 d |
| `roblog` | `logwin` with bisquare robustness weights | 21–168 d |
| `whit` | Whittaker smoother on log(*y* + *c*), fixed λ | log grid |
| `reml` | As above, λ by restricted maximum likelihood for each series, Student-t weights | none, or a minimum λ |
| `shared` | As above, λ = σ²/τ²: noise σ estimated per site, process variance τ² common to all sites | τ grid |
| `roll` | Centred rolling mean, original scale | 14–56 d |

*c* = κ × the 95th percentile of the series, κ ∈ {0.01, 0.03, 0.1}. *P* ∈ {1.5, 2, 3}. Both were tuned with the setting, so that no method was handicapped by the detection rule.

## Simulation

Series were generated at the observed sampling dates of the single-site series of SARS-CoV-2, influenza A, influenza B and RSV (≥60 dates, ≥365 d).

- **S1, parametric waves and noise.** Asymmetric waves with exponential growth and decline (doubling 7–21 d, halving 10–35 d), a second hump in 25%; annual for influenza and RSV, every 3–7 months for SARS-CoV-2.
- **S2, clinical curves.** Weekly provincial test positivity (PHAC, 2023–2026), interpolated, shifted by up to ±30 d. Wave shapes are observed rather than assumed.
- **S3, observed noise.** S1 waves for SARS-CoV-2 multiplied by the site's own pepper mild mottle virus (PMMoV) series divided by its median. PMMoV is a faecal indicator without epidemic waves, so its variation represents sampling, flow and laboratory noise.

Noise in S1 and S2 was lognormal, with SD estimated per site from differences between samples ≤8 d apart, independently of any smoother; 75% of its variance was independent between samples and 25% had a 14-day correlation time, approximating the PMMoV variogram. Outliers (3%) and non-detects (at the site's observed proportion) were added.

Sites were divided at random into a tuning half and a test half. Settings were chosen on the tuning half. All reported results are from the test half.

## Outcomes

**Primary.** Wave timing error (d per true wave): the generalized optimal sub-pattern assignment (GOSPA) metric with order 1, α = 2 and cut-off 42 d. Detected and true waves are matched one to one; each matched pair contributes its absolute peak-date error, and each missed or false wave contributes 21 d.

**Secondary (simulation).**

- sensitivity and positive predictive value;
- bias and SD of peak date, onset (25%, 50%), mid-wave date, duration and log height;
- change in bias between sampling three times per week and weekly, on the same true curve;
- type I error of a two-group comparison of peak dates when the groups differ only in sampling frequency;
- reliability of each timing measure, λ = σ²(true)/(σ²(true) + σ²(error)), and the number of sites needed to detect a correlation of 0.3.

**Observed data (no known truth).**

- split-half: timing error between fits to alternate samples of the same series;
- thinning: timing error between the full series and one sample per week, at sites sampled ≥2 times per week;
- record length: timing error between the fit to the full record and to its last 365 d;
- false waves per year in PMMoV (negative control);
- MAD of the offset from provincial clinical peaks, and proportion of clinical peaks without a wave within ±42 d.

## Decision rule

LOESS is retained unless an alternative meets all of the following against the best LOESS setting: primary outcome ≥10% lower in the test half; 95% CI of the ratio (bootstrap over sites) below 1; and split-half error and clinical offset MAD not worse by >10%. The same rule applies to replacing the current default spans with another LOESS setting.

## Deviations from the plan

Recorded after the analysis was run. Items 1–3 followed a first run in which both halves of the sites had been scored.

1. **Grids extended.** The best windows of three LOESS methods (168 d) and of the rolling mean (56 d) lay at the edge of their grids. Windows of 196, 224 and 280 d (rolling mean: 70, 84 and 112 d) and κ = 0.003 were added. The best LOESS changed from degree 1, 112 d to degree 2, 196 d; the two did not differ materially (ratio 1.01, 95% CI 1.00–1.02).
2. **Density-weighted spline added (`whitd`).** Splines shifted onset when sampling was reduced to weekly. A version weighted by the days each sample represents was added to test whether this was inherent to splines; it was not.
3. **Replicates increased** from 2 to 3 (tuning) and from 4 to 10 (evaluation).
4. **Outcomes added.** Primary outcome at cut-offs of 28 and 84 d; bootstrap stability of the chosen setting; type I error for record length; correlation of observed wave characteristics with record length; split-half reliability of seasonal timing, which replaced reliability calculated from an assumed between-site SD.
5. **Penalized splines** used Student-t weights in every version, not only with REML.
6. **Further methods screened.** After the main analysis, 103 automated agents (a small language model) were run: 71 each implemented one method, 25 performed robustness checks, and 7 reviewed the design or proposed methods. Methods were tuned on simulated series from half of the tuning sites. Those without lower error than the 196-day LOESS on both that set and a set from the other half were discarded (51 of 71). The remaining 20 were scored on new series at the evaluation sites, under the decision rule above. Scores were recalculated from the submitted code. Each method had at most about 12 tuning runs.
7. **Robustness checks added** (swarm/confirm.mjs): Gaussian waves on the original scale, noise-only series, noise SD of 0.4 against 0.8, tenfold wave height, and waves peaking in the last 28 d. The agents' own check results were used only to select these checks and are not reported.
