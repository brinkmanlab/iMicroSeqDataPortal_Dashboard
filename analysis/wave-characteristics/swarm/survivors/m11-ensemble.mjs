// Ensemble of log-scale smoothers from lib.mjs METHODS, averaged on the log(y + c) scale.
import { METHODS, offset } from '../../lib.mjs';

const K = 0.1; // c = K x 95th percentile of y
const MEMBERS = [
  ['logwin', 196],
  ['logwin', 224],
  ['roblog', 140],
  ['whitd', 5],
  ['whitd', 5.5],
  ['reml', 4],
  ['shared', -2.75],
];

export function fit(x, y) {
  const c = offset(y, K);
  const fits = MEMBERS.map(([m, v]) => METHODS[m].fit(x, y, v, K));
  const n = fits[0].length;
  const out = new Array(n);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (const f of fits) s += Math.log(f[i] + c);
    out[i] = Math.max(0, Math.exp(s / fits.length) - c);
  }
  return out;
}
