// Analyses page (analysis.html, /analysis; linked from no page, like /beta): the list of analyses and the one chosen
// (?a=<id>, default the first). Each analysis is run by hand on a frozen copy of the data (analysis/<id>/ in the repo),
// which writes public/analysis/<id>/results.json and its entry in public/analysis/index.json:
// [{ id, title, summary, dataAsOf, ranAt }]. Its page part is js/analysis-<id>.js, exporting render(rootEl, results, entry).
// Browser globals are only touched inside functions and in the last line, so the pure helpers import fine in Node.
import { panel, setFooter, getParam, setParams } from './charts.js';
import { getJSON } from './viral.js';

export const INDEX = 'analysis/index.json';

// The analysis asked for, else the first; null when there are none. Ids are checked, as they name a module file.
export function pick(list, want) {
  const ok = list.filter((a) => /^[a-z0-9-]+$/.test(a?.id || ''));
  return ok.find((a) => a.id === want) || ok[0] || null;
}

export const dateText = (iso) => new Date(iso).toLocaleDateString('en-CA', { dateStyle: 'medium', timeZone: 'UTC' });

function cards(navEl, list, chosen) {
  navEl.replaceChildren(...list.map((a) => {
    const link = document.createElement('a');
    link.className = 'analysis-card';
    link.href = `?a=${encodeURIComponent(a.id)}`;
    if (a.id === chosen.id) link.setAttribute('aria-current', 'page');
    const title = document.createElement('strong');
    title.textContent = a.title;
    const summary = document.createElement('span');
    summary.textContent = a.summary;
    const when = document.createElement('span');
    when.className = 'analysis-card-date';
    when.textContent = `Snapshot ${dateText(a.dataAsOf)} · analysed ${dateText(a.ranAt)}`;
    link.append(title, summary, when);
    return link;
  }));
}

function analyses(navEl, rootEl) {
  setFooter();
  panel(rootEl, async () => {
    const list = await getJSON(INDEX, { cache: 'no-cache' });
    const entry = pick(list, getParam('a'));
    if (!entry) {
      rootEl.textContent = 'No analyses available.';
      return;
    }
    cards(navEl, list, entry);
    setParams({ a: entry.id === list[0].id ? null : entry.id });
    const [mod, results] = await Promise.all([
      import(`./analysis-${entry.id}.js`),
      getJSON(`analysis/${entry.id}/results.json?v=${encodeURIComponent(entry.ranAt)}`),
    ]);
    await mod.render(rootEl, results, entry);
  });
}

if (typeof document !== 'undefined') analyses(document.getElementById('analysis-list'), document.getElementById('analysis-root'));
