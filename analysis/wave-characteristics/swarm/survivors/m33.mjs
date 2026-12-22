// Method 33: penalized spline on log(y + c) with an asymmetric (expectile) loss, fitted by IRLS.
// Each iteration solves a weighted Whittaker problem with weights 2 tau (positive residuals) or 2 (1 - tau) (negative).
// tau = 0.5 gives ordinary penalized least squares.
import { whittaker, offset } from '../../lib.mjs';

const TAU = 0.4;        // expectile, tuned in 0.3 to 0.7
const LOG10_LAMBDA = 4.5; // penalty on second differences, daily grid
const KAPPA = 0.05;     // offset c = KAPPA x 95th percentile of y
const MAX_IT = 30;

export function fit(x, y) {
  const c = offset(y, KAPPA);
  const z = Float64Array.from(y, (v) => Math.log(v + c));
  const x0 = x[0], m = x[x.length - 1] - x0 + 1;
  const lambda = 10 ** LOG10_LAMBDA;
  let w = z.map(() => 1);
  let f = Float64Array.from(whittaker(x, z, w, x0, m, lambda).f);
  for (let it = 0; it < MAX_IT; it++) {
    w = z.map((v, i) => 2 * (v - f[x[i] - x0] > 0 ? TAU : 1 - TAU));
    const g = Float64Array.from(whittaker(x, z, w, x0, m, lambda).f);
    let change = 0;
    for (let k = 0; k < m; k++) change = Math.max(change, Math.abs(g[k] - f[k]));
    f = g;
    if (change < 1e-6) break;
  }
  return Array.from(f, (v) => Math.max(0, Math.exp(Math.min(v, 700)) - c));
}
