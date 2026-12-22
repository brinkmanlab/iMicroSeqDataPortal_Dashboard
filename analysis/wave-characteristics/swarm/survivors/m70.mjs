// Method 70: weighted average of peak dates from four log-scale LOESS windows (112, 168, 196, 224 days).
// Peaks from all windows are pooled and clustered; a wave is kept only when at least MIN windows find it.
import { METHODS, waves } from '../../lib.mjs';

const WINS = [112, 168, 196, 224];
const KAPPA = 0.01; // offset c = KAPPA x 95th percentile of y
const GAP = 28; // max days between neighbouring peaks in one cluster
const MIN = 3; // windows that must find a wave (of 4)

export function detect(x, y) {
  const x0 = x[0];
  const all = [];
  WINS.forEach((w, wi) => {
    const f = METHODS.logwin.fit(x, y, w, KAPPA);
    for (const p of waves(f, x0, 2, 0.1)) all.push({ ...p, wi });
  });
  all.sort((a, b) => a.peak - b.peak);

  const clusters = [];
  for (const p of all) {
    const last = clusters.at(-1);
    if (last && p.peak - last.at(-1).peak <= GAP) last.push(p);
    else clusters.push([p]);
  }

  const out = [];
  for (const cl of clusters) {
    const c0 = cl.reduce((s, p) => s + p.peak, 0) / cl.length;
    // one entry per window: the peak nearest the cluster centre
    const best = new Map();
    for (const p of cl) {
      const cur = best.get(p.wi);
      if (!cur || Math.abs(p.peak - c0) < Math.abs(cur.peak - c0)) best.set(p.wi, p);
    }
    if (best.size < MIN) continue;
    const ps = [...best.values()];
    // equal weights across the windows that found the wave
    const avg = (k) => ps.reduce((s, p) => s + p[k], 0) / ps.length;
    out.push({ peak: avg('peak'), on50: avg('on50'), off50: avg('off50') });
  }
  return out;
}
