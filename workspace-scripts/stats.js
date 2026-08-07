/**
 * stats.js — the analysis toolkit seeded into the coach's workspace.
 *
 * This exists so the nightly loop does not need a container. The plan is blunt
 * about it: if the container fires on most nights, something is wrong. Almost
 * every question this coach asks is a difference in means, a rate comparison,
 * or a resampled confidence interval, and none of those need scipy.
 *
 * Everything is deterministic given a seed. An agent that re-runs an analysis
 * must get the same number back, or the experiment record is worthless.
 *
 * Import from analysis code as:
 *   import * as stats from "/scripts/stats.js";
 */

/** Deterministic PRNG (mulberry32). Same seed, same stream, every time. */
export function rng(seed = 1) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function mean(values) {
  if (values.length === 0) return NaN;
  let total = 0;
  for (const v of values) total += v;
  return total / values.length;
}

export function variance(values) {
  const n = values.length;
  if (n < 2) return NaN;
  const m = mean(values);
  let sum = 0;
  for (const v of values) sum += (v - m) * (v - m);
  return sum / (n - 1);
}

export function stdev(values) {
  return Math.sqrt(variance(values));
}

export function median(values) {
  return quantile(values, 0.5);
}

/** Linear-interpolated quantile on a copy; input order is preserved. */
export function quantile(values, q) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  if (sorted.length === 1) return sorted[0];
  const pos = (sorted.length - 1) * q;
  const lo = Math.floor(pos);
  const hi = Math.ceil(pos);
  if (lo === hi) return sorted[lo];
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (pos - lo);
}

export function describe(values) {
  const clean = values.filter((v) => Number.isFinite(v));
  return {
    n: clean.length,
    mean: mean(clean),
    sd: stdev(clean),
    median: median(clean),
    p25: quantile(clean, 0.25),
    p75: quantile(clean, 0.75),
    min: clean.length ? Math.min(...clean) : NaN,
    max: clean.length ? Math.max(...clean) : NaN,
  };
}

/**
 * Welch's t-test — unequal variances, which is the realistic default when
 * comparing two buckets of a golfer's shots.
 */
export function welchTTest(a, b) {
  const na = a.length;
  const nb = b.length;
  if (na < 2 || nb < 2) {
    return { t: NaN, df: NaN, p: NaN, diff: mean(a) - mean(b), nA: na, nB: nb };
  }

  const va = variance(a);
  const vb = variance(b);
  const se = Math.sqrt(va / na + vb / nb);
  const diff = mean(a) - mean(b);

  if (se === 0) {
    return { t: NaN, df: NaN, p: NaN, diff, nA: na, nB: nb };
  }

  const t = diff / se;
  const df =
    Math.pow(va / na + vb / nb, 2) /
    (Math.pow(va / na, 2) / (na - 1) + Math.pow(vb / nb, 2) / (nb - 1));

  return { t, df, p: twoSidedTP(t, df), diff, nA: na, nB: nb };
}

/** Two-sided p-value from the Student-t distribution. */
export function twoSidedTP(t, df) {
  if (!Number.isFinite(t) || !Number.isFinite(df) || df <= 0) return NaN;
  const x = df / (df + t * t);
  return regularizedIncompleteBeta(x, df / 2, 0.5);
}

/**
 * Permutation test on the difference in means.
 *
 * Preferred over the t-test for this data: shot distributions are skewed and
 * bounded, sample sizes are small, and a permutation test makes no distributional
 * assumption. Deterministic given `seed`.
 */
export function permutationTest(a, b, options = {}) {
  const iterations = options.iterations ?? 10000;
  const next = rng(options.seed ?? 42);

  const observed = mean(a) - mean(b);
  const pooled = [...a, ...b];
  const na = a.length;

  if (na === 0 || b.length === 0) {
    return { diff: observed, p: NaN, iterations: 0, nA: na, nB: b.length };
  }

  let atLeastAsExtreme = 0;
  const shuffled = [...pooled];

  for (let i = 0; i < iterations; i++) {
    // Fisher-Yates on a reused buffer.
    for (let j = shuffled.length - 1; j > 0; j--) {
      const k = Math.floor(next() * (j + 1));
      const tmp = shuffled[j];
      shuffled[j] = shuffled[k];
      shuffled[k] = tmp;
    }
    const diff = mean(shuffled.slice(0, na)) - mean(shuffled.slice(na));
    if (Math.abs(diff) >= Math.abs(observed)) atLeastAsExtreme++;
  }

  // Add-one smoothing: never report p = 0 from a finite resample.
  return {
    diff: observed,
    p: (atLeastAsExtreme + 1) / (iterations + 1),
    iterations,
    nA: na,
    nB: b.length,
  };
}

/** Percentile bootstrap CI for any statistic. Deterministic given `seed`. */
export function bootstrapCI(values, options = {}) {
  const iterations = options.iterations ?? 5000;
  const alpha = options.alpha ?? 0.05;
  const statistic = options.statistic ?? mean;
  const next = rng(options.seed ?? 42);
  const n = values.length;

  if (n === 0) return { estimate: NaN, lo: NaN, hi: NaN, n: 0 };

  const estimates = new Array(iterations);
  const sample = new Array(n);

  for (let i = 0; i < iterations; i++) {
    for (let j = 0; j < n; j++) {
      sample[j] = values[Math.floor(next() * n)];
    }
    estimates[i] = statistic(sample);
  }

  return {
    estimate: statistic(values),
    lo: quantile(estimates, alpha / 2),
    hi: quantile(estimates, 1 - alpha / 2),
    n,
  };
}

/** Bootstrap CI on the difference in means between two independent groups. */
export function bootstrapDiffCI(a, b, options = {}) {
  const iterations = options.iterations ?? 5000;
  const alpha = options.alpha ?? 0.05;
  const next = rng(options.seed ?? 42);

  if (a.length === 0 || b.length === 0) {
    return { estimate: NaN, lo: NaN, hi: NaN, nA: a.length, nB: b.length };
  }

  const diffs = new Array(iterations);
  for (let i = 0; i < iterations; i++) {
    let sumA = 0;
    for (let j = 0; j < a.length; j++) sumA += a[Math.floor(next() * a.length)];
    let sumB = 0;
    for (let j = 0; j < b.length; j++) sumB += b[Math.floor(next() * b.length)];
    diffs[i] = sumA / a.length - sumB / b.length;
  }

  return {
    estimate: mean(a) - mean(b),
    lo: quantile(diffs, alpha / 2),
    hi: quantile(diffs, 1 - alpha / 2),
    nA: a.length,
    nB: b.length,
  };
}

/** Cohen's d with pooled SD. Reported alongside — never instead of — strokes. */
export function cohensD(a, b) {
  const na = a.length;
  const nb = b.length;
  if (na < 2 || nb < 2) return NaN;
  const pooled = Math.sqrt(((na - 1) * variance(a) + (nb - 1) * variance(b)) / (na + nb - 2));
  if (pooled === 0) return NaN;
  return (mean(a) - mean(b)) / pooled;
}

/** Two-proportion z-test, for hit rates: fairways, GIR, up-and-down. */
export function proportionTest(successesA, nA, successesB, nB) {
  if (nA === 0 || nB === 0) return { diff: NaN, z: NaN, p: NaN };
  const pA = successesA / nA;
  const pB = successesB / nB;
  const pooled = (successesA + successesB) / (nA + nB);
  const se = Math.sqrt(pooled * (1 - pooled) * (1 / nA + 1 / nB));
  if (se === 0) return { diff: pA - pB, z: NaN, p: NaN };
  const z = (pA - pB) / se;
  return { diff: pA - pB, z, p: 2 * (1 - normalCdf(Math.abs(z))) };
}

/** Ordinary least squares slope and intercept, for trend over time. */
export function linearFit(xs, ys) {
  const n = Math.min(xs.length, ys.length);
  if (n < 2) return { slope: NaN, intercept: NaN, r2: NaN, n };

  const mx = mean(xs.slice(0, n));
  const my = mean(ys.slice(0, n));

  let sxy = 0;
  let sxx = 0;
  for (let i = 0; i < n; i++) {
    sxy += (xs[i] - mx) * (ys[i] - my);
    sxx += (xs[i] - mx) * (xs[i] - mx);
  }
  if (sxx === 0) return { slope: NaN, intercept: NaN, r2: NaN, n };

  const slope = sxy / sxx;
  const intercept = my - slope * mx;

  let ssRes = 0;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    const predicted = intercept + slope * xs[i];
    ssRes += Math.pow(ys[i] - predicted, 2);
    ssTot += Math.pow(ys[i] - my, 2);
  }

  return { slope, intercept, r2: ssTot === 0 ? NaN : 1 - ssRes / ssTot, n };
}

/**
 * Benjamini-Hochberg adjusted p-values.
 *
 * If you ever compare more than one bucket in a single analysis, run the
 * p-values through this before drawing a conclusion from any of them.
 */
export function benjaminiHochberg(pValues) {
  const n = pValues.length;
  if (n === 0) return [];
  const indexed = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const adjusted = new Array(n);
  let previous = 1;
  for (let rank = n; rank >= 1; rank--) {
    const entry = indexed[rank - 1];
    const value = Math.min(previous, (entry.p * n) / rank);
    adjusted[entry.i] = value;
    previous = value;
  }
  return adjusted;
}

export function normalCdf(z) {
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

/** Abramowitz & Stegun 7.1.26. Accurate to ~1.5e-7, ample here. */
function erf(x) {
  const sign = x < 0 ? -1 : 1;
  const ax = Math.abs(x);
  const t = 1 / (1 + 0.3275911 * ax);
  const y =
    1 -
    ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) *
      t *
      Math.exp(-ax * ax);
  return sign * y;
}

/** Regularized incomplete beta, via the Numerical Recipes continued fraction. */
function regularizedIncompleteBeta(x, a, b) {
  if (x <= 0) return 0;
  if (x >= 1) return 1;

  const lbeta =
    logGamma(a + b) - logGamma(a) - logGamma(b) + a * Math.log(x) + b * Math.log(1 - x);

  if (x < (a + 1) / (a + b + 2)) {
    return (Math.exp(lbeta) * betaContinuedFraction(x, a, b)) / a;
  }
  return 1 - (Math.exp(lbeta) * betaContinuedFraction(1 - x, b, a)) / b;
}

function betaContinuedFraction(x, a, b) {
  const tiny = 1e-30;
  const epsilon = 3e-12;
  const maxIterations = 300;

  const qab = a + b;
  const qap = a + 1;
  const qam = a - 1;

  let c = 1;
  let d = 1 - (qab * x) / qap;
  if (Math.abs(d) < tiny) d = tiny;
  d = 1 / d;
  let h = d;

  for (let m = 1; m <= maxIterations; m++) {
    const m2 = 2 * m;

    let numerator = (m * (b - m) * x) / ((qam + m2) * (a + m2));
    d = 1 + numerator * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + numerator / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    h *= d * c;

    numerator = (-(a + m) * (qab + m) * x) / ((a + m2) * (qap + m2));
    d = 1 + numerator * d;
    if (Math.abs(d) < tiny) d = tiny;
    c = 1 + numerator / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;

    const delta = d * c;
    h *= delta;

    if (Math.abs(delta - 1) < epsilon) break;
  }

  return h;
}

/** Lanczos approximation. */
function logGamma(z) {
  const coefficients = [
    76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155,
    0.1208650973866179e-2, -0.5395239384953e-5,
  ];
  let x = z;
  let y = z;
  let tmp = x + 5.5;
  tmp -= (x + 0.5) * Math.log(tmp);
  let series = 1.000000000190015;
  for (let j = 0; j < 6; j++) {
    series += coefficients[j] / ++y;
  }
  return -tmp + Math.log((2.5066282746310005 * series) / x);
}
