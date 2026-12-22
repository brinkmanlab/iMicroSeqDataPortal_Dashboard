// Method 68: peak date as the centre of the top part of the 196-day log LOESS wave.
// Waves: P = 2 prominence and 10% height on the 196-day log LOESS (lib.mjs). For each wave, the top part is the
// contiguous run of days around the peak where the smooth is at or above base + Q x (peak - base), base being the
// lower of the two troughs reached by walking down from the peak. Peak date = centre of that run.
const { METHODS, waves } = await import('../../lib.mjs');

const WIN = 196, KAPPA = 0.003, Q = 0.8, FOLD = 2, MIN_H = 0.1;

export function detect(x, y) {
  const f = METHODS.logwin.fit(x, y, WIN, KAPPA);
  const x0 = x[0];
  return waves(f, x0, FOLD, MIN_H).map((w) => {
    const p = w.peak - x0;
    let l = p, r = p;
    while (l > 0 && f[l - 1] <= f[l]) l--;
    while (r < f.length - 1 && f[r + 1] <= f[r]) r++;
    const base = Math.min(f[l], f[r]);
    const level = base + Q * (f[p] - base);
    let a = p, b = p;
    while (a > l && f[a - 1] >= level) a--;
    while (b < r && f[b + 1] >= level) b++;
    return { peak: x0 + (a + b) / 2, on50: w.on50, off50: w.off50 };
  });
}
