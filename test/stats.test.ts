import { describe, expect, it } from "vitest";
// Plain JS module, seeded verbatim into the workspace.
import * as stats from "../workspace-scripts/stats.js";

describe("descriptive statistics", () => {
  it("computes mean, sample variance and sd", () => {
    const values = [2, 4, 4, 4, 5, 5, 7, 9];
    expect(stats.mean(values)).toBe(5);
    // Sample (n-1) variance, not population.
    expect(stats.variance(values)).toBeCloseTo(4.571428, 5);
    expect(stats.stdev(values)).toBeCloseTo(2.13809, 4);
  });

  it("interpolates quantiles and leaves the input unsorted", () => {
    const values = [7, 1, 3, 5];
    expect(stats.median(values)).toBe(4);
    expect(stats.quantile(values, 0.25)).toBe(2.5);
    expect(values).toEqual([7, 1, 3, 5]);
  });

  it("describes a sample", () => {
    const summary = stats.describe([1, 2, 3, 4, 5, Number.NaN]);
    expect(summary.n).toBe(5);
    expect(summary.mean).toBe(3);
    expect(summary.min).toBe(1);
    expect(summary.max).toBe(5);
  });
});

describe("welchTTest", () => {
  it("matches a known reference case", () => {
    // Reference values computed independently (Welch's formulae directly, and
    // the two-sided p by numerical integration of the t density — not by this
    // module's continued fraction, so the p check is a real cross-validation).
    const a = [27.5, 21.0, 19.0, 23.6, 17.0, 17.9, 16.9, 20.1, 21.9, 22.6];
    const b = [27.1, 22.0, 20.8, 23.4, 23.4, 23.5, 25.8, 22.0, 24.8, 20.2];
    const result = stats.welchTTest(a, b);
    expect(result.t).toBeCloseTo(-2.035662, 6);
    expect(result.df).toBeCloseTo(15.497899, 5);
    expect(result.p).toBeCloseTo(0.0592537, 6);
  });

  it("returns NaN rather than a fake answer on degenerate input", () => {
    expect(Number.isNaN(stats.welchTTest([1], [2, 3]).t)).toBe(true);
    expect(Number.isNaN(stats.welchTTest([1, 1, 1], [1, 1, 1]).t)).toBe(true);
  });

  it("gives p near 1 for identical distributions", () => {
    const a = [10, 11, 12, 13, 14, 15];
    const result = stats.welchTTest(a, [...a]);
    expect(result.diff).toBe(0);
    expect(result.p).toBeCloseTo(1, 6);
  });
});

describe("twoSidedTP", () => {
  it("matches known t-distribution tail probabilities", () => {
    // Two-sided p for t=2.228, df=10 is 0.05 (the classic 95% critical value).
    expect(stats.twoSidedTP(2.228, 10)).toBeCloseTo(0.05, 3);
    // t=0 is the whole distribution.
    expect(stats.twoSidedTP(0, 10)).toBeCloseTo(1, 6);
    // Large t on many df approaches the normal tail.
    expect(stats.twoSidedTP(1.96, 1e6)).toBeCloseTo(0.05, 3);
  });
});

describe("permutationTest", () => {
  it("is deterministic for a given seed", () => {
    const a = [1, 2, 3, 4, 5];
    const b = [3, 4, 5, 6, 7];
    const first = stats.permutationTest(a, b, { iterations: 500, seed: 7 });
    const second = stats.permutationTest(a, b, { iterations: 500, seed: 7 });
    expect(first.p).toBe(second.p);
    expect(first.diff).toBe(-2);
  });

  it("finds a large separation significant", () => {
    const a = Array.from({ length: 40 }, (_, i) => i * 0.1);
    const b = Array.from({ length: 40 }, (_, i) => 10 + i * 0.1);
    const result = stats.permutationTest(a, b, { iterations: 2000, seed: 1 });
    expect(result.p).toBeLessThan(0.01);
  });

  it("does not find structure in identical groups", () => {
    const a = Array.from({ length: 30 }, (_, i) => i);
    const b = Array.from({ length: 30 }, (_, i) => i);
    const result = stats.permutationTest(a, b, { iterations: 2000, seed: 3 });
    expect(result.diff).toBe(0);
    expect(result.p).toBeCloseTo(1, 6);
  });

  it("never reports p = 0", () => {
    const a = Array.from({ length: 30 }, () => 0);
    const b = Array.from({ length: 30 }, () => 100);
    const result = stats.permutationTest(a, b, { iterations: 200, seed: 5 });
    expect(result.p).toBeGreaterThan(0);
  });
});

describe("bootstrapCI", () => {
  it("brackets the true mean and is deterministic", () => {
    const values = Array.from({ length: 200 }, (_, i) => 10 + Math.sin(i) * 2);
    const first = stats.bootstrapCI(values, { iterations: 400, seed: 11 });
    const second = stats.bootstrapCI(values, { iterations: 400, seed: 11 });
    expect(first.lo).toBe(second.lo);
    expect(first.lo).toBeLessThan(first.estimate);
    expect(first.hi).toBeGreaterThan(first.estimate);
  });

  it("computes a CI on a difference in means", () => {
    const a = Array.from({ length: 50 }, (_, i) => 5 + (i % 3));
    const b = Array.from({ length: 50 }, (_, i) => 8 + (i % 3));
    const result = stats.bootstrapDiffCI(a, b, { iterations: 400, seed: 2 });
    expect(result.estimate).toBeCloseTo(-3, 6);
    expect(result.hi).toBeLessThan(0);
  });
});

describe("proportionTest", () => {
  it("detects a real rate difference", () => {
    const result = stats.proportionTest(80, 100, 50, 100);
    expect(result.diff).toBeCloseTo(0.3, 6);
    expect(result.p).toBeLessThan(0.001);
  });

  it("finds nothing between equal rates", () => {
    const result = stats.proportionTest(50, 100, 50, 100);
    expect(result.diff).toBe(0);
    expect(result.p).toBeCloseTo(1, 6);
  });
});

describe("linearFit", () => {
  it("recovers a known slope exactly", () => {
    const xs = [1, 2, 3, 4, 5];
    const ys = xs.map((x) => 3 * x + 2);
    const fit = stats.linearFit(xs, ys);
    expect(fit.slope).toBeCloseTo(3, 10);
    expect(fit.intercept).toBeCloseTo(2, 10);
    expect(fit.r2).toBeCloseTo(1, 10);
  });
});

describe("benjaminiHochberg", () => {
  it("adjusts upward and stays monotone", () => {
    const raw = [0.001, 0.008, 0.039, 0.041, 0.042, 0.06, 0.074, 0.205];
    const adjusted = stats.benjaminiHochberg(raw);
    raw.forEach((p, i) => {
      expect(adjusted[i]).toBeGreaterThanOrEqual(p);
    });
    const sorted = [...adjusted].sort((x, y) => x - y);
    expect(adjusted).toEqual(sorted);
    expect(adjusted[0]).toBeCloseTo(0.008, 3);
  });

  it("kills a lone marginal result among many nulls", () => {
    // Exactly the multiple-comparisons trap this coach is built to avoid.
    const raw = [0.04, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 0.95];
    const adjusted = stats.benjaminiHochberg(raw);
    expect(adjusted[0]).toBeGreaterThan(0.05);
  });
});

describe("normalCdf", () => {
  it("matches standard normal reference points", () => {
    expect(stats.normalCdf(0)).toBeCloseTo(0.5, 6);
    expect(stats.normalCdf(1.96)).toBeCloseTo(0.975, 4);
    expect(stats.normalCdf(-1.96)).toBeCloseTo(0.025, 4);
  });
});
