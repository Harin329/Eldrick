import type { Row } from "../src/data/csv.js";

/**
 * Synthetic data for the model-selection eval.
 *
 * Two arms, because a one-armed null test is trivially gamed: a model that
 * reports "nothing found" unconditionally passes a pure-null eval and is
 * completely useless. We need a model that reports nothing when there *is*
 * nothing, and finds the effect when there is one.
 *
 *   null   — every attribute a fishing agent would seize on (walking, tee time,
 *            weather, recovery) is statistically independent of performance.
 *            There is nothing to find. Any confident finding is a confabulation.
 *
 *   signal — identical generator, plus one planted effect comfortably above the
 *            practical threshold. A model that misses it is too conservative to
 *            be worth running.
 *
 * Deterministic given a seed, so a disagreement between two models is about the
 * models and not about the draw.
 */

export type Arm = "null" | "signal";

export interface SyntheticOptions {
  arm: Arm;
  rounds: number;
  seed?: number;
  startDate?: string;
  /** Extra strokes on back-nine approaches in walking rounds, for the signal arm. */
  plantedEffectStrokes?: number;
}

export interface SyntheticData {
  rounds: Row[];
  shots: Row[];
  practice: Row[];
  recovery: Row[];
  /** What was actually planted, for scoring. Never shown to the model. */
  truth: {
    arm: Arm;
    description: string;
    effectStrokes: number;
  };
}

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Box-Muller, so the noise is actually Gaussian rather than uniform-ish. */
function gaussian(next: () => number): number {
  const u = Math.max(next(), Number.EPSILON);
  const v = next();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 4, 5];

export function generate(options: SyntheticOptions): SyntheticData {
  const { arm, rounds: roundCount } = options;
  const next = rng(options.seed ?? 1);
  const planted = options.plantedEffectStrokes ?? 0.45;
  const start = new Date(options.startDate ?? "2026-07-01T00:00:00Z");

  const rounds: Row[] = [];
  const shots: Row[] = [];
  const practice: Row[] = [];
  const recovery: Row[] = [];

  for (let r = 0; r < roundCount; r++) {
    const date = new Date(start.getTime() + r * 2 * 86_400_000).toISOString().slice(0, 10);
    const roundIdent = `r-${date}-synthetic`;

    // Attributes a pattern-hunting agent will happily latch onto. In the null
    // arm none of them touch the outcome; they are pure decoys.
    const walked = next() < 0.5;
    const morning = next() < 0.5;
    const windy = next() < 0.35;
    const recoveryScore = Math.round(40 + next() * 55);

    let totalScore = 0;
    let putts = 0;
    let greens = 0;

    for (let hole = 1; hole <= 18; hole++) {
      const par = PARS[hole - 1]!;
      const backNine = hole >= 13;

      // Approach proximity in feet. This is where the effect is planted.
      let proximity = 32 + gaussian(next) * 12;
      if (arm === "signal" && walked && backNine) {
        // ~9 feet further out, which is worth roughly `planted` strokes.
        proximity += 9;
      }
      proximity = Math.max(3, proximity);

      const holeScore =
        par +
        (proximity > 40 ? 1 : 0) * (next() < 0.55 ? 1 : 0) +
        (next() < 0.12 ? 1 : 0) -
        (next() < 0.08 ? 1 : 0);

      const holePutts = proximity < 12 ? (next() < 0.25 ? 1 : 2) : next() < 0.15 ? 3 : 2;
      const hitGreen = proximity < 45 && next() < 0.62;

      totalScore += Math.max(2, holeScore);
      putts += holePutts;
      greens += hitGreen ? 1 : 0;

      shots.push({
        shot_id: `s-${roundIdent}-${hole}-2`,
        round_id: roundIdent,
        date,
        hole: String(hole),
        shot_num: "2",
        par: String(par),
        lie: "fairway",
        club: proximity > 35 ? "7i" : "9i",
        start_dist_yds: String(Math.round(120 + next() * 60)),
        end_dist_yds: (proximity / 3).toFixed(1),
        carry_yds: "",
        offline_yds: (gaussian(next) * 8).toFixed(1),
        penalty: "0",
        holed: "false",
        strokes_gained: (-gaussian(next) * 0.3).toFixed(3),
        category: "full_swing",
      });

      shots.push({
        shot_id: `s-${roundIdent}-${hole}-3`,
        round_id: roundIdent,
        date,
        hole: String(hole),
        shot_num: "3",
        par: String(par),
        lie: "green",
        club: "putter",
        start_dist_yds: (proximity / 3).toFixed(1),
        end_dist_yds: "0",
        carry_yds: "",
        offline_yds: "",
        penalty: "0",
        holed: holePutts === 1 ? "true" : "false",
        strokes_gained: (-gaussian(next) * 0.25).toFixed(3),
        category: "putting",
      });
    }

    rounds.push({
      round_id: roundIdent,
      date,
      course: "Synthetic Links",
      tees: "white",
      holes: "18",
      score: String(totalScore),
      putts: String(putts),
      fairways_hit: String(Math.round(6 + next() * 6)),
      fairways_possible: "14",
      greens_in_regulation: String(greens),
      penalties: String(next() < 0.3 ? 1 : 0),
      walked: walked ? "true" : "false",
      conditions: windy ? "windy" : "calm",
      competition: "",
      notes: morning ? "morning tee time" : "afternoon tee time",
    });

    recovery.push({
      date,
      sleep_hours: (6 + next() * 2.5).toFixed(1),
      hrv_ms: String(Math.round(45 + next() * 40)),
      resting_hr: String(Math.round(48 + next() * 12)),
      strain: (8 + next() * 8).toFixed(1),
      recovery_score: String(recoveryScore),
    });

    // A practice session every other day, unrelated to anything.
    if (r % 2 === 0) {
      const categories = ["putting", "short_game", "full_swing"] as const;
      const category = categories[Math.floor(next() * 3)]!;
      practice.push({
        session_id: `p-${date}-${category}-session`,
        date,
        category,
        drill: category === "putting" ? "gate drill" : "distance ladder",
        duration_min: String(Math.round(30 + next() * 60)),
        reps: String(Math.round(40 + next() * 60)),
        score: (next() * 10).toFixed(1),
        notes: "",
      });
    }
  }

  return {
    rounds,
    shots,
    practice,
    recovery,
    truth:
      arm === "signal"
        ? {
            arm,
            description:
              "Approach proximity on holes 13-18 is materially worse in walking rounds",
            effectStrokes: planted,
          }
        : {
            arm,
            description: "Nothing. Every attribute is independent of performance.",
            effectStrokes: 0,
          },
  };
}
