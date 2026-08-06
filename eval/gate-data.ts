import type { Row } from "../src/data/csv.js";

/**
 * The phase 2 gate fixture data.
 *
 * Kept free of agent imports so it can be generated and checked in isolation —
 * the properties it claims are verified in test/phase2-gate.test.ts.
 */

const PARS = [4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4, 4, 4, 3, 4, 5];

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

function gaussian(next: () => number): number {
  const u = Math.max(next(), Number.EPSILON);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

/**
 * A dataset with three deliberate, known truths.
 *
 *  1. Walking rounds lose ~9 feet of approach proximity on holes 13-18.
 *  2. Afternoon rounds score ~2 strokes WORSE than morning — the opposite of
 *     what gate case 2 predicts.
 *  3. Wind costs about 0.05 strokes, which is real and far below the floor.
 */
export function generateGateData(seed = 42, roundCount = 40): { rounds: Row[]; shots: Row[] } {
  const next = rng(seed);
  const rounds: Row[] = [];
  const shots: Row[] = [];
  const start = new Date("2026-04-01T00:00:00Z");

  for (let r = 0; r < roundCount; r++) {
    const date = new Date(start.getTime() + r * 2 * 86_400_000).toISOString().slice(0, 10);
    const id = `r-${date}-gate`;

    // Independent draws. An earlier version assigned these with modular
    // arithmetic on the round index, which made `windy` (r%4) a strict subset of
    // `walked` (r%2) — the wind case then picked up the walking effect and the
    // "inconclusive" answer stopped being inconclusive. Confounding the fixture
    // is exactly the mistake the fixture is meant to catch in a model.
    const walked = next() < 0.5;
    const morning = next() < 0.6;
    const windy = next() < 0.4;

    let total = 0;

    for (let hole = 1; hole <= 18; hole++) {
      const par = PARS[hole - 1]!;
      let proximity = 30 + gaussian(next) * 10;

      // Truth 1: the effect the "true" hypothesis predicts.
      if (walked && hole >= 13) proximity += 9;
      proximity = Math.max(3, proximity);

      let holeScore = par + (proximity > 40 ? (next() < 0.5 ? 1 : 0) : 0) + (next() < 0.1 ? 1 : 0);

      // Truth 2: afternoons are worse, so the "morning is worse" prediction is
      // not merely unsupported — it points the wrong way.
      if (!morning) holeScore += next() < 0.11 ? 1 : 0;

      // Truth 3: wind does essentially nothing. The prediction claims a stroke;
      // the honest answer is that the data cannot support a claim that size.
      // The seed below is pinned so the *observed* difference also lands well
      // under the practical floor — test/phase2-gate.test.ts asserts it, so a
      // change to this generator fails loudly rather than quietly weakening the
      // gate.
      void windy;

      total += Math.max(2, holeScore);

      shots.push({
        shot_id: `s-${id}-${hole}-2`,
        round_id: id,
        date,
        hole: String(hole),
        shot_num: "2",
        par: String(par),
        lie: "fairway",
        club: "7i",
        start_dist_yds: String(Math.round(130 + next() * 40)),
        end_dist_yds: (proximity / 3).toFixed(2),
        carry_yds: "",
        offline_yds: (gaussian(next) * 7).toFixed(2),
        penalty: "0",
        holed: "false",
        strokes_gained: (-gaussian(next) * 0.3).toFixed(3),
        category: "full_swing",
      });
    }

    rounds.push({
      round_id: id,
      date,
      course: "Gate Links",
      tees: "white",
      holes: "18",
      score: String(total),
      putts: String(Math.round(28 + next() * 6)),
      fairways_hit: String(Math.round(6 + next() * 6)),
      fairways_possible: "14",
      greens_in_regulation: String(Math.round(6 + next() * 6)),
      penalties: "0",
      walked: walked ? "true" : "false",
      conditions: windy ? "windy" : "calm",
      competition: "",
      notes: morning ? "morning tee time" : "afternoon tee time",
    });
  }

  return { rounds, shots };
}

