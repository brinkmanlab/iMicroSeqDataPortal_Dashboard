// Definitions of technical terms on the analyses page. define(el) underlines the first use of each term in every
// section of el; the definition opens on hover, tap, or keyboard focus. glossaryList(el) lists the terms used in el.
// To add a term: one line in TERMS (label, pattern as written in the text, definition in one or two plain sentences).
// Browser globals are only touched inside functions, so the pure helpers import fine in Node.

export const TERMS = [
  ['LOESS', /\bLOESS\b/, 'Locally weighted regression. The trend at each date comes from a small curve fitted to the samples around that date only, with the closest samples counting most.'],
  ['Span', /\bspans?\b/i, 'The share of a series\' samples used to fit each point of a LOESS trend. At span 0.2, each point uses the nearest 20% of samples, so the number of days covered grows as the record gets longer.'],
  ['Fixed window', /\bfixed(?:[ -]\d+-day)?[ -]windows?\b|\b\d+-day (?:LOESS )?window\b/i, 'A set number of days from which samples are used to fit each point of the trend, half on each side of the date. It is the same for every site, however long its record is.'],
  ['Degree', /\bdegree [12]\b/i, 'The type of small curve fitted around each date. Degree 1 is a straight line. Degree 2 is a parabola, which can bend and so follow a peak more closely.'],
  ['Smoother', /\bsmoothers?\b/i, 'Any method that draws a trend through noisy measurements.'],
  ['Log scale', /\blog(?:arithmic)?[ -](?:scale|transformed)\b|\blog transform\b/i, 'Values replaced by their logarithm, so that equal steps are equal ratios: a doubling looks the same at low and at high levels. A single very high sample then has less pull on the trend.'],
  ['Record length', /\brecord length\b/i, 'The time from the first to the last sample of a series.'],
  ['Prominence', /\bprominence\b/i, 'How far a peak stands out from its surroundings: here, the ratio of the peak to the higher of the two low points beside it. A prominence of 2-fold means the level at least doubled before the peak and at least halved after it.'],
  ['Trough', /\btroughs?\b/i, 'The low point of the trend between two waves.'],
  ['Onset', /\bonsets?\b/i, 'The start of a wave: here, the date on which the trend had completed half of its rise from the trough before the wave to the peak.'],
  ['Local maximum', /\blocal maxim(?:um|a)\b/i, 'A date at which the trend is higher than just before and just after it: a hilltop, whether large or small.'],
  ['Wave timing error', /\bwave timing error\b/i, 'The main score of this analysis, in days per true wave. It adds the error in peak date of each wave found to a fixed penalty for each wave that was missed or falsely detected. Lower is better.'],
  ['GOSPA', /\bGOSPA\b/, 'Generalized optimal sub-pattern assignment: a score developed for tracking objects by radar. It pairs detected with true objects, then adds up the distances between pairs and a penalty for each object without a partner.'],
  ['Sensitivity', /\bsensitivity\b/i, 'The share of true waves that were detected.'],
  ['PPV', /\bPPV\b|\bpositive predictive value\b/, 'Positive predictive value: the share of detected waves that were real.'],
  ['95% confidence interval', /\b95% (?:CIs?|(?:confidence )?intervals?)\b/, 'A range that shows the uncertainty of an estimate. If the study were repeated many times, about 95% of the ranges calculated this way would contain the true value.'],
  ['Bootstrap', /\bbootstrap\b/i, 'A way to measure uncertainty: the data are resampled at random many times, the result is recalculated each time, and the spread of the results is reported.'],
  ['SD', /\bSDs?\b|\bstandard deviations?\b/, 'Standard deviation: the typical distance of individual values from their mean.'],
  ['Bias', /\bbias\b/i, 'The average error, with its sign. A bias of zero means that errors in both directions cancel out, not that they are small.'],
  ['Standard error', /\b1 SE\b|\bstandard errors?\b/, 'SE: the uncertainty of an estimated mean. It shrinks as more data are averaged.'],
  ['One-standard-error rule', /\bone-(?:standard-error|SE) rule\b/i, 'Settings whose error is within one standard error of the lowest are treated as equally good, because a difference that small could be due to chance.'],
  ['Cross-validation', /\bcross-validat(?:ion|ed)\b|\bCV error\b/i, 'A test of prediction. Part of the data is hidden, the trend is fitted to the rest, and the trend is compared with the hidden part. This is repeated until every part has been hidden once.'],
  ['Leave-one-out', /\bleave-one-date-out\b/i, 'Cross-validation in which a single sampling date is hidden at a time.'],
  ['Undersmoothing', /\bundersmoothing\b/i, 'Too little smoothing: the trend follows random noise as if it were signal.'],
  ['Autocorrelation', /\bautocorrelat(?:ion|ed)\b/i, 'Samples taken close together in time resemble each other, so each new one adds less information than an independent sample would.'],
  ['MAD', /\bMAD\b|\bmedian absolute deviation\b/, 'Median absolute deviation: the typical distance of values from their median. Unlike the standard deviation, it is barely affected by a few extreme values.'],
  ['Penalized spline', /\bpenalized (?:\(Whittaker\) )?(?:splines?|smoother)\b/i, 'A smooth curve chosen as a compromise: it should pass close to the samples, but it is penalized for bending. A larger penalty gives a smoother curve.'],
  ['REML', /\bREML\b|\brestricted maximum likelihood\b/i, 'Restricted maximum likelihood: a statistical method that estimates from the data themselves how strongly to smooth each series.'],
  ['Tuning', /\btun(?:ed|ing)\b/i, 'Choosing the setting of a method on one set of data, so that it can then be judged fairly on data it has not seen.'],
  ['Negative control', /\bnegative control\b/i, 'A test in which no effect should be found. Finding one shows that the method produces false results.'],
  ['PMMoV', /\bPMMoV\b/, 'Pepper mild mottle virus: a plant virus from food that is always present in human stool. It indicates how much faecal matter is in the wastewater and does not cause epidemic waves in people.'],
  ['Non-detect', /\bnon-detects?\b/i, 'A sample in which the virus was below the level that the laboratory test can measure.'],
  ['Lognormal noise', /\blognormal\b/i, 'Random variation that multiplies the true value rather than adding to it, so high values vary more than low ones. This is typical of concentrations.'],
  ['Test positivity', /\btest[ -]positivity\b/i, 'The percentage of clinical laboratory tests for a virus that were positive.'],
  ['Split-half', /\bsplit-half\b/i, 'A test of repeatability: a series is divided into two halves (here, alternate samples), each is analysed separately, and the two answers are compared.'],
  ['Reliability', /\breliability\b/i, 'The share of the differences between sites that is real rather than measurement noise, from 0 (all noise) to 1 (no noise).'],
  ['Spearman\u2013Brown correction', /\bSpearman–Brown\b/, 'An adjustment for the fact that each half of a series holds only half of the samples and is therefore less reliable than the whole.'],
  ['Spearman ρ', /\bSpearman ρ/, 'A rank correlation from −1 to 1. It shows whether one quantity tends to increase as another does, without assuming a straight-line relation. Zero means no such tendency.'],
  ['Type I error', /\btype I error\b/i, 'A false alarm: a test reports a difference where none exists. At the 5% significance level it should occur in 5% of trials.'],
  ['Statistical power', /\bpower\b/, 'The probability that a study detects an effect that really exists. 80% is the usual target.'],
  ['Sewershed', /\bsewersheds?\b/i, 'The area whose sewers drain to one sampling site.'],
  ['Socioeconomic factors', /\bsocioeconomic factors?\b/i, 'Social and economic characteristics of a population, such as income, education, housing and employment.'],
  ['Gaussian process', /\bGaussian process\b/, 'A statistical model that treats the trend as a random smooth curve and estimates how quickly it can change from the data.'],
  ['Gaussian wave', /\bGaussian (?:waves?|on the original scale)\b/, 'A symmetric, bell-shaped wave.'],
  ['Wavelet', /\bwavelets?\b/i, 'A method that splits a signal into short oscillations of different lengths and removes those that look like noise.'],
  ['Change-point model', /\bchange-point\b/i, 'A model that divides a series into segments, with abrupt changes between them.'],
  ['Residual', /\bresiduals?\b/i, 'The difference between a measurement and the trend fitted to it.'],
  ['Robustness weights', /\brobustness weights\b|\brobust LOESS\b/i, 'Weights that reduce the influence of samples lying far from the first fitted trend, so that outliers do not distort the final one.'],
  ['Tricube weights', /\btricube weights\b/i, 'The weighting used by LOESS: full weight at the date being fitted, falling smoothly to zero at the edge of the window.'],
  ['Rolling mean', /\brolling mean\b/i, 'The plain average of all samples within a moving window.'],
  ['End-point revision', /\bend-point revision\b/i, 'How much the last value of a trend changes once later samples have been added.'],
  ['RMSE', /\bRMSE\b/, 'Root mean squared error: the typical size of an error, in which large errors count more than small ones.'],
  ['GCV and AICc', /\bGCV\b/, 'Generalized cross-validation and the corrected Akaike information criterion: formulas that choose the amount of smoothing without hiding data. Both assume that samples are independent.'],
  ['Post hoc', /\bpost hoc\b/i, 'Decided after the first results had been seen. Such results are weaker evidence than those planned in advance.'],
  ['Pre-specified', /\bpre-specified\b/i, 'Fixed in writing before the results were seen, so that the rule could not be adapted to them.'],
  ['Covariate', /\bcovariates?\b/i, 'An additional variable included in a statistical model so that its influence is not mistaken for that of the factor of interest.'],
  ['Random effect', /\brandom effects?\b/i, 'A model term for groups, such as provinces, that lets each group have its own average level.'],
  ['Permutation', /\bpermuted\b/i, 'Shuffled at random among sites. Any association that remains after shuffling is due to chance or to a fault in the method.'],
  ['Censoring model', /\bcensoring model\b/i, 'A model that treats a non-detect as "somewhere below the limit" instead of assigning it a value.'],
];

const HOW = 'Terms with a dotted underline have a short definition: point at the term, tap it, or reach it with the Tab key.';

// ─── Pure helper (exported for tests) ────────────────────────────────────────

// Text -> pieces: strings, and { i, text } for the first use of each term not in used (a set of indexes, added to).
export function splitTerms(text, used = new Set()) {
  const out = [];
  let rest = text;
  for (;;) {
    let hit = null;
    TERMS.forEach(([, re], i) => {
      const m = used.has(i) ? null : re.exec(rest);
      if (m && (!hit || m.index < hit.at || (m.index === hit.at && m[0].length > hit.text.length))) hit = { i, at: m.index, text: m[0] };
    });
    if (!hit) break;
    used.add(hit.i);
    if (hit.at) out.push(rest.slice(0, hit.at));
    out.push({ i: hit.i, text: hit.text });
    rest = rest.slice(hit.at + hit.text.length);
  }
  if (rest) out.push(rest);
  return out;
}

// ─── Page ────────────────────────────────────────────────────────────────────

const SKIP = 'a, button, select, details, h2, h3, td, .term, .analysis-chart, .analysis-refs, .no-terms';

// Call again after text inside el has changed: terms already underlined in a section are left alone.
export function define(el) {
  setup();
  const inner = el.querySelectorAll('section'), sections = inner.length ? inner : [el];
  for (const sec of sections) {
    const used = new Set([...sec.querySelectorAll('.term')].map((t) => Number(t.dataset.term)));
    const walk = document.createTreeWalker(sec, NodeFilter.SHOW_TEXT);
    const nodes = [];
    while (walk.nextNode()) if (!walk.currentNode.parentElement.closest(SKIP)) nodes.push(walk.currentNode);
    for (const node of nodes) {
      const parts = splitTerms(node.data, used);
      if (parts.every((p) => typeof p === 'string')) continue;
      node.replaceWith(...parts.map((p) => {
        if (typeof p === 'string') return p;
        const t = document.createElement('span'); // not a button: a long term must be able to wrap
        t.className = 'term';
        t.dataset.term = p.i;
        t.tabIndex = 0;
        t.setAttribute('role', 'button');
        t.setAttribute('aria-expanded', 'false');
        t.textContent = p.text;
        return t;
      }));
    }
  }
}

export const howTo = `<p class="explore-subtitle no-terms">${HOW}</p>`;

// Every term underlined in root, in alphabetical order, as a folded list (also for printing).
export function glossaryList(root, el) {
  const ids = [...new Set([...root.querySelectorAll('.term')].map((t) => Number(t.dataset.term)))];
  const box = document.createElement('details');
  box.className = 'analysis-glossary';
  const head = document.createElement('summary');
  head.textContent = `All ${ids.length} definitions`;
  const list = document.createElement('dl');
  for (const [label, , def] of ids.map((i) => TERMS[i]).sort((a, b) => a[0].localeCompare(b[0]))) {
    const dt = document.createElement('dt'), dd = document.createElement('dd');
    dt.textContent = label;
    dd.textContent = def;
    list.append(dt, dd);
  }
  box.append(head, list);
  el.replaceChildren(box);
}

// One pop-up for the page, under (or above) the open term, inside the window. A click or tap keeps it open until the
// next one elsewhere; hover and focus open it only for as long as they last.
let tip = null;
function setup() {
  if (tip) return;
  tip = document.createElement('div');
  tip.id = 'term-tip';
  tip.className = 'term-tip';
  tip.setAttribute('role', 'tooltip');
  tip.hidden = true;
  document.body.append(tip);
  let open = null, pinned = false, timer = 0;

  const close = () => {
    clearTimeout(timer);
    open?.setAttribute('aria-expanded', 'false');
    open?.removeAttribute('aria-describedby');
    open = null;
    pinned = false;
    tip.hidden = true;
  };
  const show = (t) => {
    clearTimeout(timer);
    if (open === t) return;
    close();
    const [label, , def] = TERMS[t.dataset.term];
    const b = document.createElement('strong');
    b.textContent = label;
    tip.replaceChildren(b, ` ${def}`);
    tip.style.left = tip.style.top = '0'; // measured at its full width
    tip.hidden = false;
    const r = t.getClientRects()[0], w = tip.offsetWidth, h = tip.offsetHeight, pad = 12, wide = document.documentElement.clientWidth;
    const left = Math.max(pad, Math.min(r.left, wide - w - pad));
    const top = r.bottom + 6 + h > innerHeight && r.top - 6 - h > 0 ? r.top - 6 - h : r.bottom + 6;
    tip.style.left = `${left + scrollX}px`;
    tip.style.top = `${top + scrollY}px`;
    t.setAttribute('aria-expanded', 'true');
    t.setAttribute('aria-describedby', tip.id);
    open = t;
  };
  const later = () => { clearTimeout(timer); if (!pinned) timer = setTimeout(close, 200); }; // time to move onto the pop-up
  const termOf = (e) => e.target.closest?.('.term');
  const mouse = (e) => e.pointerType === 'mouse';

  document.addEventListener('pointerover', (e) => {
    if (!mouse(e)) return;
    if (tip.contains(e.target)) clearTimeout(timer);
    else if (termOf(e) && !pinned) show(termOf(e));
  });
  document.addEventListener('pointerout', (e) => { if (mouse(e) && (termOf(e) || tip.contains(e.target))) later(); });
  document.addEventListener('click', (e) => {
    const t = termOf(e);
    if (!t) { if (!tip.contains(e.target)) close(); return; }
    if (open === t && pinned) { close(); return; }
    show(t);
    pinned = true;
  });
  document.addEventListener('focusin', (e) => { const t = termOf(e); if (t?.matches(':focus-visible')) show(t); });
  document.addEventListener('focusout', (e) => { if (termOf(e) === open && !pinned) close(); });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') close();
    const t = termOf(e);
    if (!t || (e.key !== 'Enter' && e.key !== ' ')) return;
    e.preventDefault(); // Space would scroll
    if (open === t) close(); else show(t);
  });
  addEventListener('resize', close);
}
