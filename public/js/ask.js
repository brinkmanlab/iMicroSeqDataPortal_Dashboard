// Find samples, on the beta page (beta.html, above Compare sites; /beta#ask): a question becomes portal filters.
// The Worker (POST /api/ask, cf-worker/ask.ts) asks Claude for the fields and the words used; this file matches
// the words to the stored portal values (live), shows each filter as a chip, counts the samples and links to
// the portal explorer. Claude never writes text that is shown: every message here is fixed.
// Browser globals are only touched inside functions and in the last lines, so the pure helpers import fine in Node.
import {
  ASK_API, ASK_FIELDS, ASK_NAME_FIELDS, ASK_HAS_FIELDS, ASK_ID_FIELDS, ASK_POPULATION_FIELD, ASK_EXAMPLES,
  ASK_MAX_CHARS, NULL_TERMS, DATE_FIELD, TURNSTILE_SCRIPT_URL, DOWNLOAD_API,
} from './config.js';
import { gql, and, or, not, isIn, portalUrl, bucketsQuery, aggField, sqonField } from './api.js';
import { trimBrackets, isNull } from './rules.js';
import { fmt, SPINNER } from './charts.js';

// Same text as VOCAB_QUERY in cf-worker/ask.ts (a test checks), so page and Worker share one cached answer.
export const VOCAB_QUERY = bucketsQuery([...Object.keys(ASK_FIELDS), ...Object.keys(ASK_NAME_FIELDS)]);

const LABELS = { ...ASK_HAS_FIELDS, ...ASK_ID_FIELDS, ...ASK_FIELDS, ...ASK_NAME_FIELDS };
const label = (f) => LABELS[f] || f;
const DAY = 86400000;
const MAX_SUGGEST = 12;

// Fixed messages.
export const REJECT = {
  off_topic: 'This search only finds portal samples. Describe the samples you want, for example one of the questions above.',
  analysis: "This search can't analyse data or answer questions about it; it only finds samples. Describe the samples you want.",
  unclear: "Couldn't tell which samples you mean. Try naming a place, organism, sample type or date.",
};
export const NOTE = {
  analysis_ignored: "Charts and analysis aren't available here: this is the matching data.",
  value_range_dropped: "Measurement values (like pH or viral load) can't be filtered by amount, so this shows samples that have them.",
  population_empty: 'No samples have a catchment population yet, so the population filter matches nothing.',
};
const ERROR = {
  verify: "Couldn't confirm you're not a bot. Reload the page and try again.",
  script: "Couldn't load the bot check (an ad blocker may block it). Reload the page and try again.",
  busy: 'The search is busy. Try again in a minute.',
  unavailable: 'The search is unavailable right now. The rest of the dashboard still works.',
  limit: 'Too many questions at once. Wait a few seconds and try again.',
  question: `Questions can be up to ${ASK_MAX_CHARS} characters.`,
  portal: "Couldn't reach the data portal. Try again.",
  filter: "This filter can't be downloaded: remove some filters and try again.",
  other: 'Something went wrong. Try again.',
};

// ─── Pure helpers (exported for tests) ───────────────────────────────────────

// Lower case, letters and digits only, single spaces: "Banff  WWTP!" -> "banff wwtp".
export const norm = (s) => trimBrackets(s).toLowerCase().normalize('NFKD').replace(/[̀-ͯ]/g, '')
  .replace(/[^a-z0-9]+/g, ' ').trim();

// Portal answer -> { vocab: { field: [{ key, label, count }] } without null terms, nulls: every null spelling seen }.
export function vocabFrom(aggs) {
  const vocab = {};
  const nulls = new Set(NULL_TERMS);
  for (const f of [...Object.keys(ASK_FIELDS), ...Object.keys(ASK_NAME_FIELDS)]) {
    vocab[f] = [];
    for (const b of aggs[aggField(f)]?.buckets ?? []) {
      if (isNull(b.key)) nulls.add(b.key);
      else vocab[f].push({ key: b.key, label: trimBrackets(b.key), count: b.doc_count });
    }
  }
  return { vocab, nulls: [...nulls] };
}

const hasWords = (text, words) => ` ${text} `.includes(` ${words} `);

// Stored values for one word: the same text (every spelling), else values containing the word,
// else values the word contains (4+ letters, so "N" doesn't match everything).
export function matchValues(list, word) {
  const w = norm(word);
  if (!w) return [];
  const same = list.filter((v) => norm(v.label) === w);
  if (same.length) return same;
  const inside = list.filter((v) => hasWords(norm(v.label), w));
  if (inside.length) return inside;
  return list.filter((v) => norm(v.label).length >= 4 && hasWords(w, norm(v.label)));
}

// Matches -> one chip per value (all spellings of it together), largest first.
function valueChips(field, found, exclude) {
  const groups = new Map();
  for (const v of found) {
    const k = norm(v.label);
    if (!groups.has(k)) groups.set(k, { label: v.label, keys: [], count: 0 });
    const g = groups.get(k);
    g.keys.push(v.key);
    g.count += v.count;
  }
  return [...groups.values()].sort((a, b) => b.count - a.count).map((g) => ({
    id: `value:${field}:${exclude}:${norm(g.label)}`, kind: 'value', field, exclude: !!exclude, keys: g.keys,
    text: `${label(field)}: ${exclude ? 'not ' : ''}${g.label}`,
  }));
}

export const chipFor = (vocab, field, valueLabel) =>
  valueChips(field, vocab[field].filter((v) => norm(v.label) === norm(valueLabel)), false)[0];

// "YYYY-MM-DD" -> epoch ms at UTC midnight, or null.
const dayMs = (s) => (/^\d{4}-\d{2}-\d{2}$/.test(s || '') && Number.isFinite(Date.parse(`${s}T00:00:00Z`)) ? Date.parse(`${s}T00:00:00Z`) : null);

// Claude's answer -> chips (one filter each, removable) and misses (words with no stored value).
// IDs are looked up separately (idQuery), as they need a portal query.
export function resolve(a, { vocab, nulls }) {
  const chips = [];
  const misses = [];
  const add = (c) => { if (c && !chips.some((x) => x.id === c.id)) chips.push(c); };
  for (const f of a.filters ?? []) {
    if (!vocab[f.field]) continue;
    for (const word of f.values ?? []) {
      let field = f.field;
      let found = matchValues(vocab[field], word);
      if (!found.length) { // the value may sit in another field ("Surface water" is a site and a material)
        for (const [g, list] of Object.entries(vocab)) {
          const same = list.filter((v) => norm(v.label) === norm(word));
          if (same.length) { field = g; found = same; break; }
        }
      }
      if (found.length) valueChips(field, found, f.exclude).forEach(add);
      else misses.push({ field: f.field, word });
    }
  }
  for (const h of a.has ?? []) {
    add({ id: `has:${h.field}:${!!h.missing}`, kind: 'has', field: h.field, missing: !!h.missing, keys: nulls,
      text: `${label(h.field)}: ${h.missing ? 'missing' : 'has data'}` });
  }
  const from = dayMs(a.date_from);
  const to = dayMs(a.date_to);
  if (from != null || to != null) {
    const text = from != null && to != null ? `Collected ${a.date_from} to ${a.date_to}`
      : from != null ? `Collected from ${a.date_from}` : `Collected up to ${a.date_to}`;
    add({ id: 'range:date', kind: 'range', field: DATE_FIELD, min: from, max: to == null ? null : to + DAY, text });
  }
  const pMin = Number.isFinite(a.population_min) ? a.population_min : null;
  const pMax = Number.isFinite(a.population_max) ? a.population_max : null;
  if (pMin != null || pMax != null) {
    const text = pMin != null && pMax != null ? `Catchment population ${fmt(pMin)} to ${fmt(pMax)}`
      : pMin != null ? `Catchment population at least ${fmt(pMin)}` : `Catchment population up to ${fmt(pMax)}`;
    add({ id: 'range:population', kind: 'range', field: ASK_POPULATION_FIELD, min: pMin, max: pMax == null ? null : pMax + 1, text });
  }
  return { chips, misses };
}

// IDs: one block per ID field, filtered to the IDs (as typed, upper and lower case). The buckets left are the matches.
export function idQuery(ids) {
  const variants = [...new Set(ids.flatMap((id) => [id, id.toUpperCase(), id.toLowerCase()]))];
  const fields = Object.keys(ASK_ID_FIELDS);
  const blocks = fields.map((f) =>
    `${f}: aggregations(filters: $${f}, aggregations_filter_themselves: true) { data__${f} { buckets { key doc_count } } }`);
  return {
    query: `query(${fields.map((f) => `$${f}: JSON`).join(', ')}) { analysis { ${blocks.join(' ')} } }`,
    variables: Object.fromEntries(fields.map((f) => [f, and(isIn(f, variants))])),
  };
}

export function idChips(analysis, ids) {
  const chips = [];
  const found = new Set();
  for (const f of Object.keys(ASK_ID_FIELDS)) {
    for (const b of analysis[f]?.[`data__${f}`]?.buckets ?? []) {
      chips.push({ id: `id:${f}:${b.key}`, kind: 'id', field: f, keys: [b.key], text: `${label(f)}: ${b.key}` });
      found.add(b.key.toLowerCase());
    }
  }
  return { chips, misses: ids.filter((id) => !found.has(id.toLowerCase())).map((word) => ({ field: 'id', word })) };
}

// Chips -> one SQON. Values of one field (and exclude) mean any of them, IDs mean any of them, the rest all of them.
export function buildSqon(chips) {
  const groups = new Map();
  const rest = [];
  const ids = [];
  for (const c of chips) {
    if (c.kind === 'value') {
      const k = `${c.field}|${c.exclude}`;
      if (!groups.has(k)) groups.set(k, { field: c.field, exclude: c.exclude, keys: [] });
      groups.get(k).keys.push(...c.keys);
    } else if (c.kind === 'has') {
      rest.push(c.missing ? isIn(c.field, c.keys) : not(isIn(c.field, c.keys)));
    } else if (c.kind === 'range') {
      if (c.min != null) rest.push({ op: '>=', content: { fieldName: sqonField(c.field), value: c.min } });
      if (c.max != null) rest.push({ op: '<', content: { fieldName: sqonField(c.field), value: c.max } });
    } else if (c.kind === 'id') {
      ids.push(isIn(c.field, c.keys));
    }
  }
  const values = [...groups.values()].map((g) => (g.exclude ? not(isIn(g.field, g.keys)) : isIn(g.field, g.keys)));
  const parts = [...values, ...rest, ids.length > 1 ? or(...ids) : ids[0]].filter(Boolean);
  return parts.length ? and(...parts) : null;
}

// A word with no stored value -> what to offer instead: small fields list their values,
// name fields list names sharing a word (3+ letters) with it. Largest first.
export function suggestions(vocab, miss) {
  const list = vocab[miss.field];
  if (!list) return [];
  const byCount = (l) => [...l].sort((a, b) => b.count - a.count);
  if (ASK_FIELDS[miss.field]) return byCount(list).slice(0, MAX_SUGGEST);
  const words = norm(miss.word).split(' ').filter((w) => w.length >= 3);
  const near = (w, x) => x.startsWith(w) || (x.length >= 3 && w.startsWith(x));
  return byCount(list.filter((v) => words.some((w) => norm(v.label).split(' ').some((x) => near(w, x))))).slice(0, MAX_SUGGEST);
}

export function missText(miss) {
  if (miss.field === 'id') return `No sample ID or accession “${miss.word}” found.`;
  return `No ${label(miss.field).toLowerCase()} matching “${miss.word}”.`;
}

// ─── Page ────────────────────────────────────────────────────────────────────

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const COUNT_QUERY = (pop) => `query($f: JSON) { analysis { hits(filters: $f, first: 0) { total }${
  pop ? ` aggregations { data__${ASK_POPULATION_FIELD} { stats { count } } }` : ''} } }`;

let view = { chips: [], misses: [], notes: [] };
let vocabulary = null; // resolved once per page
const getVocab = async () => (vocabulary ??= vocabFrom((await gql(VOCAB_QUERY)).analysis.aggregations));

// Turnstile: script and widget load on first use of the box; each question gets a fresh token.
let turnstileReady = null;
let widget = null;
let waiting = null;
let used = false;

function loadTurnstile() {
  turnstileReady ??= (async () => {
    const { siteKey } = await (await fetch(ASK_API)).json();
    if (!siteKey) throw Object.assign(new Error('no site key'), { code: 'unavailable' });
    await new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = TURNSTILE_SCRIPT_URL;
      s.async = true;
      s.onload = resolve;
      s.onerror = () => reject(Object.assign(new Error('turnstile script'), { code: 'script' }));
      document.head.append(s);
    });
    widget = window.turnstile.render('#ask-turnstile', {
      sitekey: siteKey,
      execution: 'execute',
      appearance: 'interaction-only', // shown only if Cloudflare wants the visitor to click
      callback: (t) => waiting?.resolve(t),
      'error-callback': () => waiting?.reject(Object.assign(new Error('turnstile'), { code: 'verify' })),
    });
  })();
  turnstileReady.catch(() => { turnstileReady = null; });
  return turnstileReady;
}

async function token() {
  await loadTurnstile();
  return new Promise((resolve, reject) => {
    waiting = { resolve, reject };
    if (used) window.turnstile.reset(widget);
    used = true;
    window.turnstile.execute(widget);
  });
}

// Download: a fresh Turnstile token, then a form POST into a hidden frame, so the file streams to disk and the
// page stays. A file never loads the frame; an error answer (JSON) does, so a load means it failed.
function downloadFrame() {
  let frame = document.getElementById('ask-download-frame');
  if (frame) return frame;
  frame = Object.assign(document.createElement('iframe'), { id: 'ask-download-frame', name: 'ask-download-frame', hidden: true });
  frame.addEventListener('load', () => {
    if (!frame.dataset.pending) return; // the empty frame loading at first
    frame.dataset.pending = '';
    let code = 'other';
    try {
      code = JSON.parse(frame.contentDocument.body.textContent).error || code;
    } catch {
      // not our JSON error
    }
    setNote(ERROR[code] || ERROR.other, true);
  });
  document.body.append(frame);
  return frame;
}

// The line under the download link: status while it starts, or what went wrong (red).
function setNote(text, failed = false) {
  const note = document.getElementById('ask-download-note');
  if (!note) return;
  note.textContent = text;
  note.classList.toggle('ask-error', failed);
}

async function download(sqon, btn) {
  btn.disabled = true;
  setNote("Checking you're not a bot…");
  try {
    const t = await token();
    const frame = downloadFrame();
    const form = Object.assign(document.createElement('form'), { method: 'POST', action: DOWNLOAD_API, target: frame.name, hidden: true });
    for (const [name, value] of Object.entries({ sqon: JSON.stringify(sqon), token: t })) {
      form.append(Object.assign(document.createElement('input'), { type: 'hidden', name, value }));
    }
    document.body.append(form);
    frame.dataset.pending = '1';
    form.submit();
    form.remove();
    setNote("The download starts in a few seconds and carries on in your browser's downloads list.");
  } catch (e) {
    setNote(ERROR[e.code] || ERROR.other, true);
  } finally {
    btn.disabled = false;
  }
}

async function askWorker(q) {
  const res = await fetch(ASK_API, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q, token: await token() }),
  });
  if (res.ok) return res.json();
  const { error } = await res.json().catch(() => ({}));
  throw Object.assign(new Error(`ask ${res.status}`), { code: res.status === 429 ? 'limit' : error });
}

// "Try an example": shown on a fresh load and whenever a search ends without results (rejected, error, no
// samples, no filters left); hidden while filters are shown.
function showExamples(on) {
  const section = document.getElementById('ask-examples')?.closest('section');
  if (section) section.hidden = !on;
}

function message(html) {
  showExamples(true);
  document.getElementById('ask-result').innerHTML = `<p class="ask-message ask-error">${html}</p>`;
}

async function submit(q) {
  q = q.replace(/\s+/g, ' ').trim();
  if (!q) return;
  const btn = document.getElementById('ask-submit');
  btn.disabled = true;
  document.getElementById('ask-result').innerHTML = `<div class="panel-loading" aria-busy="true">${SPINNER}</div>`;
  try {
    const [answer, v] = await Promise.all([askWorker(q), getVocab().catch((e) => { throw Object.assign(e, { code: 'portal' }); })]);
    if (!answer.ok) return message(esc(REJECT[answer.reason] || REJECT.unclear));
    const { chips, misses } = resolve(answer, v);
    if (answer.ids?.length) {
      const { query, variables } = idQuery(answer.ids);
      const found = idChips((await gql(query, variables)).analysis, answer.ids);
      chips.push(...found.chips);
      misses.push(...found.misses);
    }
    if (!chips.length && !misses.length) return message(esc(REJECT.unclear));
    view = { chips, misses, notes: answer.notes ?? [] };
    await draw();
  } catch (e) {
    message(esc(ERROR[e.code] || ERROR.other));
  } finally {
    btn.disabled = false;
  }
}

// Chips, notes, misses with suggestions, then the count and the portal link (recounted when chips change).
async function draw() {
  const el = document.getElementById('ask-result');
  const { chips, misses, notes } = view;
  const chip = (c, i) => `<span class="beta-chip">${esc(c.text)}<button type="button" class="beta-chip-remove" data-remove="${i}" aria-label="Remove ${esc(c.text)}">×</button></span>`;
  // Words not found: the ones with suggestions go in a "Suggested filters" box, the rest are plain lines.
  const offers = misses.map((m) => (vocabulary ? suggestions(vocabulary.vocab, m) : []));
  const plain = misses.filter((m, i) => !offers[i].length).map((m) => `<p class="ask-message ask-error">${esc(missText(m))}</p>`).join('');
  const suggested = misses.map((m, i) => {
    if (!offers[i].length) return '';
    const pills = offers[i].map((s) => `<button type="button" class="ask-pill" data-miss="${i}" data-field="${esc(m.field)}" data-label="${esc(s.label)}">+ ${esc(s.label)}</button>`).join('');
    const lead = ASK_FIELDS[m.field] ? 'The portal has:' : 'Did you mean:';
    return `<div class="ask-miss"><p><span class="ask-error">${esc(missText(m))}</span> ${lead}</p><div class="beta-chips">${pills}</div></div>`;
  }).join('');
  const missHtml = plain + (suggested
    ? `<section class="ask-suggest"><h3 class="ask-section-title">Suggested filters</h3>${suggested}</section>` : '');
  const sqon = buildSqon(chips);
  const pop = chips.some((c) => c.field === ASK_POPULATION_FIELD);
  el.innerHTML = `${chips.length ? `<section class="ask-filters"><h3 class="ask-section-title">Filters applied</h3><div class="beta-chips">${chips.map(chip).join('')}</div></section>` : ''}
    ${notes.filter((n) => NOTE[n]).map((n) => `<p class="ask-note">${esc(NOTE[n])}</p>`).join('')}
    ${missHtml}
    <div class="ask-count" id="ask-count">${sqon ? SPINNER : ''}</div>`;
  el.querySelectorAll('[data-remove]').forEach((b) => {
    b.onclick = () => { view.chips.splice(Number(b.dataset.remove), 1); draw(); };
  });
  el.querySelectorAll('[data-miss]').forEach((b) => {
    b.onclick = () => {
      view.chips.push(chipFor(vocabulary.vocab, b.dataset.field, b.dataset.label));
      view.misses.splice(Number(b.dataset.miss), 1);
      draw();
    };
  });
  showExamples(!chips.length);
  if (!sqon) return;
  const countEl = document.getElementById('ask-count');
  try {
    const d = (await gql(COUNT_QUERY(pop), { f: sqon })).analysis;
    if (countEl !== document.getElementById('ask-count')) return; // chips changed meanwhile
    const n = d.hits.total;
    const popEmpty = pop && !d.aggregations?.[`data__${ASK_POPULATION_FIELD}`]?.stats?.count;
    countEl.innerHTML = (popEmpty ? `<p class="ask-note">${esc(NOTE.population_empty)}</p>` : '') + (n
      ? `<p class="ask-total">${fmt(n)} sample${n === 1 ? '' : 's'}</p>
        <a class="primary-cta" href="${esc(portalUrl(sqon))}" target="_blank" rel="noopener">Explore in the data portal ↗</a>
        <p class="ask-download"><button type="button" class="ask-link" id="ask-download">Download ${fmt(n)} sample${n === 1 ? '' : 's'} (TSV)</button></p>
        <p class="ask-download" id="ask-download-note"></p>`
      : '<p class="ask-total ask-error">No samples match all of these filters. Remove one to widen the search.</p>');
    if (!n) showExamples(true);
    const btn = document.getElementById('ask-download');
    if (btn) btn.onclick = () => download(sqon, btn);
  } catch {
    if (countEl === document.getElementById('ask-count')) {
      countEl.innerHTML = `<p class="ask-message ask-error">${esc(ERROR.portal)}</p><a class="explore-cta" href="${esc(portalUrl(sqon))}" target="_blank" rel="noopener">Explore in the data portal anyway ↗</a>`;
      showExamples(true);
    }
  }
}

// The beta page's own script fills the footer.
function init() {
  const form = document.getElementById('ask-form');
  if (!form) return;
  const input = document.getElementById('ask-q');
  input.maxLength = ASK_MAX_CHARS;
  input.addEventListener('focus', () => { loadTurnstile().catch(() => {}); getVocab().catch(() => {}); }, { once: true });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    submit(input.value);
  });
  document.getElementById('ask-examples').innerHTML = ASK_EXAMPLES
    .map((q) => `<button type="button" class="ask-pill">${esc(q)}</button>`).join('');
  document.querySelectorAll('#ask-examples button').forEach((b) => {
    b.onclick = () => {
      input.value = b.textContent;
      submit(input.value);
    };
  });
}

if (typeof document !== 'undefined') init();
