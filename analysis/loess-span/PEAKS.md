# Agreement of LOESS-smoothed wastewater peaks with clinical laboratory peaks

Status: matching rules were specified on 2026-12-21, before any wastewater peak was compared with a clinical peak. Changes made after the first results are marked as post hoc.

## Summary

**Objective.** To assess which LOESS span gives wastewater peaks a consistent temporal relation to an independent clinical signal: weekly laboratory test positivity.

**Methods.** Wastewater series for influenza A, influenza B, RSV and SARS-CoV-2 (snapshot 2026-11-15) were smoothed at each span and fixed window. Each series' peaks were matched to provincial or regional test-positivity peaks from the PHAC Respiratory Virus Detection Surveillance System, 2023-24 to 2025-26 [1]. The primary outcome was the median absolute deviation (MAD) of the wastewater − clinical peak offset, which does not penalise a constant lead. Sensitivity analyses assumed leads of 0–21 d and examined the median offset as a function of span.

**Results.** There were 591 pairs from 334 series and 86 clinical peaks.

- **Influenza A, influenza B and RSV.** The defaults (0.2 single site, 0.1 combined) were among the most consistent spans and remained within the 95% CI of the closest span under every assumed lead. Median offsets at the defaults were −10 d for influenza A and B (−7 d for combined influenza A) and +4 d for RSV.
- **SARS-CoV-2.** At 0.2, no local maximum lay within ±6 weeks of the clinical peak in 59% of single-site pairs. Only spans 0.05–0.1 resolved individual waves. A 70-day window gave the most consistent offset (MAD 14 d single site, 12 d combined).

**Conclusions.** The defaults were adequate for influenza and RSV but not for SARS-CoV-2. A fixed window of 70–112 d would be adequate for all four viruses.

## Background

Published reports give national peaks only, by week:

- **Influenza 2022-23:** week 47 (ending 2022-11-26), 24.3% positive [2].
- **Influenza 2023-24:** week 52 (ending 2023-12-30), 18.7% positive; influenza B peaked in week 14 (ending 2024-04-06), 6.8% positive [3].
- **RSV and SARS-CoV-2:** no official national peak was found in a report. A preprint, not peer reviewed, reported national RSV peaks in week 1 of 2022-23, week 49 of 2023-24 and week 52 of 2024-25 [4].

Canadian studies reported wastewater signals ranging from about 1 week behind to about 3 weeks ahead of clinical indicators:

- **Influenza A, Windsor-Essex:** about 1 week behind hospitalizations; synchronous in Detroit [5].
- **Influenza A, Calgary:** strongest correlation with cases 1 week later [6].
- **Influenza A, Ajax:** 5 d ahead of cases [7].
- **RSV, Ottawa and Hamilton:** 12 d ahead of the paediatric surge [8].
- **SARS-CoV-2:** leads of 14–21 d were cited for Ottawa [8].

The literature therefore provides no site-level reference date. It does indicate that the wastewater–clinical offset should be approximately constant, and within a few weeks of zero.

## Methods

### Clinical reference data

Weekly laboratory tests, detections and percent positive by province or region were taken from the Respiratory Virus Detection Surveillance System, the data underlying FluWatch+ [1]. Season archives of `RVD_WeeklyData.csv` (paths on health-infobase.canada.ca) were:

- 2023-24: `/src/data/respiratory-virus-detections/archive/2024-09-05/RVD_WeeklyData.csv`
- 2024-25: `/src/data/respiratory-virus-detections/archive/2025-09-12/RVD_WeeklyData.csv`
- 2025-26: `/src/data/respiratory-virus-detections/archive/2026-10-02/RVD_WeeklyData.csv`

They were downloaded on 2026-12-21 and stored unmodified as [reference/RVD_WeeklyData_2023-24.csv](reference/RVD_WeeklyData_2023-24.csv), [reference/RVD_WeeklyData_2024-25.csv](reference/RVD_WeeklyData_2024-25.csv) and [reference/RVD_WeeklyData_2025-26.csv](reference/RVD_WeeklyData_2025-26.csv). The 2022-23 season was not available.

The derived peaks are in [reference/clinical-peaks.json](reference/clinical-peaks.json), with each peak's week, percent positive, tests and detections. `node analysis/loess-span/peaks.mjs --clinical` rebuilds this file from the stored files. The rebuild reproduced the initial derivation exactly: 96 peaks, 86 excluding the national series.

### Clinical peak definition

1. **Weekly signal.** Percent positive was pooled over a centred 3-week window: Σ detections / Σ tests over the week and its two neighbours, with ≥2 valid weeks. The peak date was the week-ending date minus 3 d (mid-week).
2. **Influenza A, influenza B and RSV.** One peak was defined per season (late August to late August): the week of highest pooled percent positive. It was retained if:
   - pooled positivity was ≥3%;
   - the peak week had ≥100 tests;
   - the peak week had ≥20 detections.
3. **SARS-CoV-2.** Multiple waves per year were allowed. A week was a wave peak if:
   - its pooled positivity was the maximum within ±6 weeks;
   - pooled positivity was ≥5%;
   - pooled positivity was ≥1.5 times the minimum of the preceding 8 weeks (with ≥4 such weeks available);
   - the peak week had ≥100 tests;
   - ≥6 weeks of data followed it.
4. **Geography.** Each wastewater series was matched to its own province's peaks where that province reported the virus, and otherwise to its region: Prairies (Alberta, Saskatchewan, Manitoba), Atlantic (New Brunswick, Newfoundland and Labrador, Nova Scotia, Prince Edward Island) or Territories (Yukon). National peaks were used only for validation.

Two clarifications were made after the clinical data were read and before any wastewater peak was computed:

- PHAC reports influenza and RSV for the Prairies and Atlantic Canada only as regions, so the regional fallback applied to all series there.
- SARS-CoV-2 peaks were identified on the three seasons concatenated into one weekly series, because splitting at late August truncated waves spanning the boundary.

### Validation against national reports

| Check | Reported | Pooled peak (this analysis) |
|---|---|---|
| Influenza 2023-24 | week 52, ending 2023-12-30 | influenza A, week ending 2023-12-23. The unpooled peak was the reported week; pooling shifted it 1 week earlier because week 51 had nearly equal positivity. |
| Influenza B 2023-24 | week ending 2024-04-06, 6.8% | same week; 6.5% pooled (6.8% unpooled) |
| RSV 2024-25 (preprint) | week 52 | same week |
| RSV 2023-24 (preprint) | week 49 | week 51 |

Agreement was within 1–2 weeks, which bounds the temporal precision of the comparison.

### Wastewater peaks and matching

1. **Series.** All single-site series and province aggregates (combined series without a city) for the four viruses in the frozen snapshot (2026-11-15) were used. Each whole series was fitted at each span and each fixed window with the dashboard's LOESS (`loessPredict` in `lib.mjs`), and the fit was evaluated daily.
2. **Influenza and RSV.** For each clinical peak, the wastewater peak was the date of the highest fitted value within the same season. A pair was retained if:
   - the series had ≥1 date in each of the 6 weeks before and the 6 weeks after the clinical peak;
   - the season had ≥12 dates.
3. **SARS-CoV-2.** The wastewater peak was the highest fitted value within ±6 weeks of each clinical wave peak, under the same coverage rule.
4. **Offset.** Offset = wastewater peak date − clinical peak date (d). Negative values indicate that wastewater peaked first.

### Outcomes and statistics

**Pre-specified.** For each span, virus and series type, the following were computed:

- the number of pairs;
- the median offset;
- the median absolute offset (primary outcome as pre-specified);
- the proportion within ±14 d;
- the MAD of offsets.

95% intervals were obtained by bootstrap over series (2,000 resamples), since one series contributes several seasons. Spans within the interval of the best were considered equivalent. The check passed if the default was equivalent for each virus.

**Post hoc revision (2026-12-21, after the first results).** The median absolute offset rewards a span for coinciding with the clinical week. Because wastewater is expected to lead clinical data, it can favour spans that shift the wastewater peak later. The primary outcome was therefore changed:

- **Primary: consistency.** The MAD of offsets around their own median, so a constant lead is not penalised. A pair whose fitted curve had no local maximum within the window (maximum on the window edge) was assigned an unbounded deviation. Spans lacking a maximum in ≥50% of pairs therefore had no finite score. Intervals were obtained by the same bootstrap.
- **Sensitivity 1: assumed lead.** The median |offset − *L*| for *L* = 0, −7, −14 and −21 d, each with its own equivalence group. *L* = 0 is the pre-specified outcome.
- **Sensitivity 2: offset by span.** The median offset as a function of span.

One interim rule, which excluded spans with >10% of pairs lacking a maximum, was set after the data were seen. It left no eligible span for single-site SARS-CoV-2 and was replaced by the threshold-free rule above.

## Results

There were 591 pairs from 334 series and 86 clinical peaks (national peaks excluded). Full tables are in `public/analysis/loess-span/peaks.json` and on `/analysis`.

**Table 1. Consistency of the wastewater–clinical offset.** MAD in days. "No local maximum" is the proportion of pairs without a maximum within the matching window.

| Series (default) | Virus | Pairs | Most consistent span | Equivalent spans (95% CI) | MAD at default (d) | Median offset at default (d) | No local maximum at default | Most consistent window (MAD, d) |
|---|---|---|---|---|---|---|---|---|
| Single site (0.2) | Influenza A | 105 | 0.2 | 0.05–0.4 | 17 | −10 | 1% | 280 d (15) |
| | Influenza B | 116 | 0.25 | 0.1–0.5 | 11 | −10 | 0% | 112 d (10.5) |
| | RSV | 101 | 0.15 | 0.05–0.35 | 10 | +4 | 2% | 84 d (9) |
| | SARS-CoV-2 | 180 | 0.05 | 0.05–0.1 | n/a | +32 | 59% | 70 d (14) |
| Combined (0.1) | Influenza A | 17 | 0.2 | 0.05–0.45 | 18 | −7 | 6% | 42 d (12) |
| | Influenza B | 21 | 0.05 | 0.05–0.5 | 10 | −10 | 0% | 70 d (9) |
| | RSV | 19 | 0.15 | 0.05–0.45 | 10 | +4 | 0% | 42 d (8) |
| | SARS-CoV-2 | 32 | 0.05 | 0.05 | 33.5 | +11 | 47% | 70 d (12) |

**Table 2. Span minimising the median |offset − *L*|.** An asterisk (*) marks a default outside the 95% CI of the minimising span.

| Series | Virus | *L* = 0 d | *L* = 7 d | *L* = 14 d | *L* = 21 d |
|---|---|---|---|---|---|
| Single site | Influenza A | 0.05 | 0.2 | 0.2 | 0.25 |
| | Influenza B | 0.25 | 0.25 | 0.25 | 0.45 |
| | RSV | 0.15 | 0.1 | 0.1 | 0.15 |
| | SARS-CoV-2 | 0.05 * | 0.05 * | 0.05 * | 0.45 * |
| Combined | Influenza A | 0.05 | 0.2 | 0.25 | 0.2 |
| | Influenza B | 0.05 | 0.2 | 0.1 | 0.25 |
| | RSV | 0.05 | 0.15 | 0.1 | 0.1 |
| | SARS-CoV-2 | 0.05 * | 0.05 * | 0.05 * | 0.05 |

For influenza and RSV, the defaults remained within the 95% CI of the minimising span at every assumed lead. At *L* = 21 d, the SARS-CoV-2 equivalence groups extended to large spans. This was an artefact: those curves lacked a local maximum, so their maximum lay on the window edge, 42 d before the clinical peak, and the assumed lead reduced that apparent error.

**Median offset by span.** Range over spans 0.05–0.3, single site and combined:

- Influenza A: −10 to −3 d; −9 to −3 d.
- Influenza B: −17 to −10 d; −17 to −10 d.
- RSV: +1 to +6 d; +4 to +9 d.
- SARS-CoV-2: +0.5 to +36 d; 0 to +37.5 d.

For influenza and RSV, the median offset varied by ≤7 d over this range, and not monotonically: it moved later with span for influenza A and earlier for influenza B. The RSV offset was +4 d at both 0.05 and 0.2, and +3 to +5 d for every fixed window, so it was not attributable to smoothing. The 12-day RSV lead reported in Ottawa and Hamilton [8] referred to paediatric hospital and emergency visits rather than provincial laboratory positivity, and the two estimates are not directly comparable. For SARS-CoV-2, the offset increased with span as the fitted curve ceased to resolve individual waves.

### Fits restricted to a 12-month window (post hoc)

After the viral load chart was changed on 2026-12-21 to fit only the visible date range (default 12 months), each pair was refitted on 365 d of data only: the season (late August to late August) for influenza and RSV, and a window centred on the clinical peak for SARS-CoV-2. Matching windows and scoring were unchanged ([run-window.mjs](run-window.mjs); `public/analysis/loess-span/results-12m.json`).

**Table 3. Consistency of the offset on 12-month fits.** MAD in days; default 0.2 (single site) and 0.1 (combined).

| Series | Virus | Pairs | Most consistent span | Equivalent spans (95% CI) | MAD at default (d) | Median offset at default (d) | No local maximum |
|---|---|---|---|---|---|---|---|
| Single site | Influenza A | 105 | 1 | 0.9–1 | 20 (14.5–26) | −7 | 1% |
| | Influenza B | 116 | 0.3 | 0.2–1 | 17 (12–20) | −13 | 0% |
| | RSV | 101 | 0.25 | 0.05–1 | 9 (7–15) | +7 | 0% |
| | SARS-CoV-2 | 180 | 0.2 | 0.1–0.3, 0.4 | 15 (13–19) | 0 | 11% |
| Combined | Influenza A | 17 | 1 | 0.05–1 | 14 (7–35) | −10 | 0% |
| | Influenza B | 21 | 0.4 | 0.05, 0.15–1 | 18 (7–35) | −17 | 0% |
| | RSV | 19 | 0.15 | 0.05–1 | 12 (5–18) | +6 | 0% |
| | SARS-CoV-2 | 32 | 0.25 | 0.05–0.4 | 14 (7–21) | −3 | 9% |

Span 0.3 lay within the equivalence group in every row except single-site influenza A. On 12-month fits, SARS-CoV-2 waves were resolved at 0.2 (no local maximum in 11% of pairs, against 59% on whole series).

For single-site influenza A, the MAD at 0.2 and at 1 was 10 and 10.5 d in 2023-24 (n = 45), and 20.5 and 5.5 d in 2024-25 (n = 60). In an ad hoc check (not part of run-window.mjs), at span 0.2, 21 of the 60 fits in 2024-25 had two maxima ≥50% of the season maximum and ≥3 weeks apart, against 2 of 45 in 2023-24; in those two-wave fits the MAD was 27 d at 0.2 and 6 d at 1. A span near 1 merged the two waves into one maximum near the clinical peak, whereas smaller spans resolved both and located the higher. The result was attributed to the one-peak-per-season matching rule, not to better representation of the data.
## Discussion

- **Influenza and RSV.** The defaults (0.2 single site, 0.1 combined) gave offsets as consistent as any span. Wastewater preceded laboratory positivity by a median 10 d for influenza and followed it by 4 d for RSV.
- **SARS-CoV-2.** SARS-CoV-2 waves lasted 2–4 months, whereas span 0.2 on a 3–4-year series corresponds to 7–10 months; most waves were therefore merged. Spans 0.05–0.1 or a window of about 70 d resolved them.
- **12-month fits.** When each fit was restricted to 365 d, spans 0.2–0.3 gave offsets as consistent as any span for influenza B, RSV and SARS-CoV-2, with the influenza A exception explained by two-wave seasons.
- **Fixed window.** A 70-day window was at least as consistent as the best span for SARS-CoV-2 (MAD 14 d against 16.5 d at single sites; 12 d against 17.5 d combined). Windows of 70–112 d were also consistent for influenza and RSV. This agrees with the main analysis, in which the appropriate smoothing corresponded to a duration. Adoption on the dashboard is a separate decision.

## Limitations

- **Spatial scale.** Clinical data are province- or region-wide, whereas a sewershed covers one city or part of one. A site may genuinely peak weeks before or after its province.
- **Testing practice.** Percent positive depends on who is tested; SARS-CoV-2 testing changed substantially after 2022.
- **Laboratory methods.** Wastewater laboratories and assays differ by province.
- **Regional matching.** Influenza and RSV in the Prairies and Atlantic provinces were compared with regional peaks.
- **Coverage.** The 2022-23 season was unavailable. Several Territories peaks rested on <300 tests per week.
- **Scope.** Peak timing only was assessed; peak height is addressed by the simulation in the main analysis.

## References

1. Public Health Agency of Canada. Respiratory Virus Detection Surveillance System: weekly laboratory detections by province and region, 2023-24 to 2025-26 season archives. Accessed 2026-12-21.
2. Public Health Agency of Canada. National influenza annual report, Canada, 2022–2023. Can Commun Dis Rep. 2023;49(10). [Link](https://www.canada.ca/en/public-health/services/reports-publications/canada-communicable-disease-report-ccdr/monthly-issue/2023-49/issue-10-october-2023/national-influenza-annual-report-canada-first-fall-epidemic-since-2019.html)
3. Public Health Agency of Canada. National influenza annual report, Canada, 2023–2024. Can Commun Dis Rep. 2024;50(11). [Link](https://www.canada.ca/en/public-health/services/reports-publications/canada-communicable-disease-report-ccdr/monthly-issue/2024-50/issue-11-november-2024/national-influenza-annual-report-2023-2024-focus-b.html)
4. Research Square. Preprint rs-6997148 (national RSV peak weeks; not peer reviewed). [Link](https://www.researchsquare.com/article/rs-6997148/v1)
5. Corchis-Scott R, et al. Emerg Infect Dis. 2024;30(8). [Link](https://wwwnc.cdc.gov/eid/article/30/8/24-0225)
6. PMCID PMC10678917 (influenza A in wastewater, Calgary). [Link](https://www.ncbi.nlm.nih.gov/pmc/articles/PMC10678917/)
7. de Melo T, et al. Front Public Health. 2023. doi:10.3389/fpubh.2023.1141136. [Link](https://www.frontiersin.org/articles/10.3389/fpubh.2023.1141136/full)
8. Front Public Health. 2023. doi:10.3389/fpubh.2023.1261165 (RSV in wastewater, Ottawa and Hamilton). [Link](https://www.frontiersin.org/articles/10.3389/fpubh.2023.1261165/full)
