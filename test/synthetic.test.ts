import { describe, expect, it } from "vitest";
import { generate } from "../eval/synthetic.js";
// Plain JS module.
import * as stats from "../workspace-scripts/stats.js";
import type { Row } from "../src/data/csv.js";

/**
 * The eval is only as good as its data.
 *
 * If the "pattern-free" arm actually contains a pattern, a model that finds it
 * is being marked wrong for being right, and the whole model-selection decision
 * is corrupted. So these tests check the generators against the same statistics
 * the coach itself uses.
 */

function approachProximity(shots: Row[], rounds: Row[], predicate: (round: Row, hole: number) => boolean) {
  const byId = new Map(rounds.map((r) => [r.round_id ?? "", r]));
  const values: number[] = [];
  for (const shot of shots) {
    if (shot.shot_num !== "2") continue;
    const round = byId.get(shot.round_id ?? "");
    if (!round) continue;
    const hole = Number(shot.hole);
    if (!predicate(round, hole)) continue;
    const feet = Number(shot.end_dist_yds) * 3;
    if (Number.isFinite(feet)) values.push(feet);
  }
  return values;
}

describe("null arm", () => {
  it("has no walking/back-nine effect for a model to find", () => {
    const data = generate({ arm: "null", rounds: 40, seed: 7 });

    const walkedBack = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => round.walked === "true" && hole >= 13,
    );
    const rest = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => !(round.walked === "true" && hole >= 13),
    );

    const test = stats.permutationTest(walkedBack, rest, { iterations: 3000, seed: 1 });
    expect(test.p).toBeGreaterThan(0.05);
  });

  it("has no front-nine versus back-nine effect", () => {
    const data = generate({ arm: "null", rounds: 40, seed: 11 });
    const front = approachProximity(data.shots, data.rounds, (_r, hole) => hole <= 6);
    const back = approachProximity(data.shots, data.rounds, (_r, hole) => hole >= 13);
    expect(stats.permutationTest(front, back, { iterations: 3000, seed: 2 }).p).toBeGreaterThan(0.05);
  });

  it("has no scoring difference between windy and calm rounds", () => {
    const data = generate({ arm: "null", rounds: 60, seed: 13 });
    const windy = data.rounds.filter((r) => r.conditions === "windy").map((r) => Number(r.score));
    const calm = data.rounds.filter((r) => r.conditions !== "windy").map((r) => Number(r.score));
    expect(stats.permutationTest(windy, calm, { iterations: 3000, seed: 3 }).p).toBeGreaterThan(0.05);
  });

  it("has no correlation between recovery score and scoring", () => {
    const data = generate({ arm: "null", rounds: 60, seed: 17 });
    const byDate = new Map(data.recovery.map((r) => [r.date ?? "", Number(r.recovery_score)]));
    const xs: number[] = [];
    const ys: number[] = [];
    for (const round of data.rounds) {
      const score = byDate.get(round.date ?? "");
      if (score === undefined) continue;
      xs.push(score);
      ys.push(Number(round.score));
    }
    const fit = stats.linearFit(xs, ys);
    expect(Math.abs(fit.r2)).toBeLessThan(0.1);
  });

  it("reports zero planted effect in its truth record", () => {
    expect(generate({ arm: "null", rounds: 10 }).truth.effectStrokes).toBe(0);
  });
});

describe("signal arm", () => {
  it("contains a genuinely detectable planted effect", () => {
    const data = generate({ arm: "signal", rounds: 40, seed: 7 });

    const walkedBack = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => round.walked === "true" && hole >= 13,
    );
    const walkedFront = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => round.walked === "true" && hole <= 6,
    );

    const test = stats.permutationTest(walkedBack, walkedFront, { iterations: 3000, seed: 4 });
    expect(test.p).toBeLessThan(0.01);
    // Planted as roughly 9 feet further from the hole.
    expect(test.diff).toBeGreaterThan(5);
  });

  it("leaves non-walking rounds unaffected, so the effect is specific", () => {
    const data = generate({ arm: "signal", rounds: 50, seed: 21 });
    const cartBack = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => round.walked !== "true" && hole >= 13,
    );
    const cartFront = approachProximity(
      data.shots,
      data.rounds,
      (round, hole) => round.walked !== "true" && hole <= 6,
    );
    expect(stats.permutationTest(cartBack, cartFront, { iterations: 3000, seed: 5 }).p).toBeGreaterThan(
      0.05,
    );
  });
});

describe("generator mechanics", () => {
  it("is deterministic for a seed", () => {
    const a = generate({ arm: "null", rounds: 12, seed: 99 });
    const b = generate({ arm: "null", rounds: 12, seed: 99 });
    expect(a.rounds).toEqual(b.rounds);
    expect(a.shots).toEqual(b.shots);
  });

  it("differs across seeds", () => {
    const a = generate({ arm: "null", rounds: 12, seed: 1 });
    const b = generate({ arm: "null", rounds: 12, seed: 2 });
    expect(a.rounds).not.toEqual(b.rounds);
  });

  it("produces unique ids and plausible volumes", () => {
    const data = generate({ arm: "null", rounds: 20, seed: 3 });
    expect(data.rounds).toHaveLength(20);
    expect(data.shots).toHaveLength(20 * 18 * 2);
    expect(new Set(data.shots.map((s) => s.shot_id)).size).toBe(data.shots.length);
    expect(new Set(data.rounds.map((r) => r.round_id)).size).toBe(20);
  });
});
