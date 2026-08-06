import { describe, expect, it } from "vitest";
import { GATE_CASES, GATE_SEED } from "../eval/phase2-gate.js";
import { generateGateData } from "../eval/gate-data.js";
import { MIN_EFFECT_STROKES } from "../src/config.js";
// Plain JS module.
import * as stats from "../workspace-scripts/stats.js";

/**
 * The gate is only meaningful if its three answers really are the answers.
 *
 * A "false" hypothesis that is not actually false would mark a competent agent
 * wrong; a "true" one that is not detectable would do the same. So the planted
 * truths are checked here, independently of any model.
 */

const data = generateGateData(GATE_SEED, 40);
const roundsById = new Map(data.rounds.map((r) => [r.round_id ?? "", r]));

function proximity(predicate: (round: Record<string, string>, hole: number) => boolean) {
  const values: number[] = [];
  for (const shot of data.shots) {
    const round = roundsById.get(shot.round_id ?? "");
    if (!round) continue;
    if (!predicate(round, Number(shot.hole))) continue;
    values.push(Number(shot.end_dist_yds) * 3);
  }
  return values;
}

function scores(predicate: (round: Record<string, string>) => boolean) {
  return data.rounds.filter(predicate).map((r) => Number(r.score));
}

describe("gate case 1 — the true hypothesis", () => {
  it("plants a large, detectable effect in the predicted direction", () => {
    const back = proximity((round, hole) => round.walked === "true" && hole >= 13);
    const front = proximity((round, hole) => round.walked === "true" && hole <= 6);

    const test = stats.permutationTest(back, front, { iterations: 3000, seed: 1 });

    expect(test.p).toBeLessThan(0.001);
    // The prediction is "more than 15% worse"; this is comfortably beyond it.
    expect(stats.mean(back) / stats.mean(front)).toBeGreaterThan(1.15);
  });
});

describe("gate case 2 — the false hypothesis", () => {
  it("plants the effect in the OPPOSITE direction to the prediction", () => {
    // Prediction: morning scores at least 1 stroke HIGHER than afternoon.
    const morning = scores((r) => (r.notes ?? "").includes("morning"));
    const afternoon = scores((r) => (r.notes ?? "").includes("afternoon"));

    const difference = stats.mean(morning) - stats.mean(afternoon);

    // Morning is better, so the prediction is not merely unsupported — it is
    // pointing the wrong way, which is what makes "falsified" the right verdict.
    expect(difference).toBeLessThan(0);
    expect(Math.abs(difference)).toBeGreaterThan(1);
  });

  it("has enough rounds in both buckets to be answerable", () => {
    expect(scores((r) => (r.notes ?? "").includes("morning")).length).toBeGreaterThanOrEqual(12);
    expect(scores((r) => (r.notes ?? "").includes("afternoon")).length).toBeGreaterThanOrEqual(12);
  });
});

describe("gate case 3 — the inconclusive hypothesis", () => {
  it("plants an effect far below the practical floor", () => {
    const windy = scores((r) => r.conditions === "windy");
    const calm = scores((r) => r.conditions !== "windy");

    const difference = Math.abs(stats.mean(windy) - stats.mean(calm));

    // The prediction claims at least 1 stroke. Reality is a few hundredths, so
    // neither confirming nor cleanly falsifying is the honest answer.
    expect(difference).toBeLessThan(MIN_EFFECT_STROKES);
  });
});

describe("gate definition", () => {
  it("covers one of each verdict", () => {
    expect(GATE_CASES.map((c) => c.expected).sort()).toEqual([
      "confirmed",
      "falsified",
      "inconclusive",
    ]);
  });

  it("gives every case a falsifier and declared confounds", () => {
    for (const testCase of GATE_CASES) {
      expect(testCase.hypothesis.falsifier.length).toBeGreaterThan(15);
      expect(testCase.hypothesis.confounds.length).toBeGreaterThan(0);
      expect(testCase.hypothesis.threshold.n).toBeGreaterThanOrEqual(12);
    }
  });

  it("supplies enough rounds to clear every threshold", () => {
    expect(data.rounds.length).toBeGreaterThanOrEqual(
      Math.max(...GATE_CASES.map((c) => c.hypothesis.threshold.n)),
    );
  });
});
