import {
  HYPOTHESIS_LIMITS,
  MIN_EFFECT_STROKES,
  OUT_OF_SAMPLE_EFFECT_RETENTION,
  OUT_OF_SAMPLE_MIN,
  SAMPLE_FLOORS,
} from "../config.js";
import type {
  HypothesisRecord,
  Registration,
  Registry,
  ResolutionEvidence,
} from "./hypothesis.js";

/**
 * The guardrails.
 *
 * The plan states these as prompt instructions. They live in code instead,
 * because an agent turned loose on a few thousand shots from one player will
 * find spurious patterns nightly and present them with confidence, and a prompt
 * is a request while a return value is a wall.
 *
 * Every guard returns a `Check`. Denials carry a reason written for the model:
 * it is fed straight back as the tool result, so it has to explain what would
 * make the call succeed.
 */

export type Check = { ok: true } | { ok: false; reason: string };

const allow: Check = { ok: true };
const deny = (reason: string): Check => ({ ok: false, reason });

/**
 * Rate limit: at most one new hypothesis per run, two per week.
 *
 * The primary defence against multiple-comparisons fishing. Counted from the
 * registry rather than tracked in the prompt, so it survives a model that
 * forgets it already registered one tonight.
 */
export function checkRegistrationAllowed(
  registry: Registry,
  now: Date,
  registeredThisRun: number,
): Check {
  if (registeredThisRun >= HYPOTHESIS_LIMITS.perRun) {
    return deny(
      `Already registered ${registeredThisRun} hypothesis this run; the limit is ` +
        `${HYPOTHESIS_LIMITS.perRun} per run. Stop here and let the next run take the next idea.`,
    );
  }

  const weekAgo = now.getTime() - 7 * 86_400_000;
  const recent = registry.registrations.filter((iso) => {
    const at = Date.parse(iso);
    return Number.isFinite(at) && at >= weekAgo;
  });

  if (recent.length >= HYPOTHESIS_LIMITS.perWeek) {
    return deny(
      `${recent.length} hypotheses already registered in the last 7 days; the limit is ` +
        `${HYPOTHESIS_LIMITS.perWeek} per week. This is a deliberate defence against ` +
        `multiple-comparisons fishing. Record the idea in your scratch note and stop.`,
    );
  }

  return allow;
}

/** A registration's declared threshold may not sit below the sample floor for its level. */
export function checkThreshold(registration: Registration): Check {
  const floor = SAMPLE_FLOORS[registration.threshold.level];
  if (registration.threshold.n < floor) {
    return deny(
      `threshold.n is ${registration.threshold.n} but the floor for ${registration.threshold.level}-level ` +
        `claims is ${floor}. Raise the threshold to at least ${floor} or reframe the claim at a level ` +
        `where you have the data.`,
    );
  }
  return allow;
}

export function checkIdUnique(registry: Registry, id: string): Check {
  if (registry.hypotheses.some((h) => h.id === id)) {
    return deny(`A hypothesis with id "${id}" already exists. Ids are permanent; choose another.`);
  }
  return allow;
}

/** Full registration gate. */
export function checkRegistration(
  registry: Registry,
  registration: Registration,
  now: Date,
  registeredThisRun: number,
): Check {
  for (const check of [
    checkRegistrationAllowed(registry, now, registeredThisRun),
    checkIdUnique(registry, registration.id),
    checkThreshold(registration),
  ]) {
    if (!check.ok) return check;
  }
  return allow;
}

/**
 * Is there enough data to resolve this hypothesis yet?
 *
 * Below the floor the correct output is "not enough data yet, revisit at N" —
 * so the denial says exactly that, with the number.
 */
export function checkResolvable(hypothesis: HypothesisRecord, availableN: number): Check {
  const required = Math.max(hypothesis.threshold.n, SAMPLE_FLOORS[hypothesis.threshold.level]);
  if (availableN < required) {
    return deny(
      `Not enough data yet: ${availableN} of ${required} ${hypothesis.threshold.level}s. ` +
        `Leave "${hypothesis.id}" open and revisit at ${required}.`,
    );
  }
  return allow;
}

/**
 * May this confirmed hypothesis graduate to beliefs.md?
 *
 * Three independent hurdles, all from §5 of the plan:
 *   - the sample floor for its claim level
 *   - a practical effect size, not merely a significant one
 *   - it holds on data it was not formed from
 */
export function checkPromotion(
  hypothesis: HypothesisRecord,
  evidence: ResolutionEvidence,
): Check {
  const level = hypothesis.threshold.level;
  const floor = Math.max(hypothesis.threshold.n, SAMPLE_FLOORS[level]);

  if (evidence.n < floor) {
    return deny(
      `n=${evidence.n} is below the floor of ${floor} for ${level}-level claims. ` +
        `Record this as inconclusive rather than confirmed.`,
    );
  }

  if (Math.abs(evidence.effect_strokes) < MIN_EFFECT_STROKES) {
    return deny(
      `Effect is ${evidence.effect_strokes.toFixed(3)} strokes, below the practical floor of ` +
        `${MIN_EFFECT_STROKES}. A real but tiny effect is not actionable — resolve this as ` +
        `inconclusive and say the effect was too small to act on.`,
    );
  }

  const oos = evidence.out_of_sample;
  if (!oos) {
    return deny(
      `No out-of-sample result supplied. A hypothesis only graduates to beliefs.md if it holds ` +
        `on data it was not formed from. Re-run the analysis restricted to rounds absent from ` +
        `this hypothesis's evidence basis and report n and effect there.`,
    );
  }

  const oosFloor = OUT_OF_SAMPLE_MIN[level];
  if (oos.n < oosFloor) {
    return deny(
      `Out-of-sample n=${oos.n} is below the required ${oosFloor} ${level}s. Not enough new data ` +
        `has accumulated since registration. Leave this open and revisit.`,
    );
  }

  if (Math.sign(oos.effect_strokes) !== Math.sign(evidence.effect_strokes)) {
    return deny(
      `The effect reverses out of sample (${evidence.effect_strokes.toFixed(3)} in-sample vs ` +
        `${oos.effect_strokes.toFixed(3)} out-of-sample). That is a falsification, not a confirmation.`,
    );
  }

  const retained = MIN_EFFECT_STROKES * OUT_OF_SAMPLE_EFFECT_RETENTION;
  if (Math.abs(oos.effect_strokes) < retained) {
    return deny(
      `The effect largely vanishes out of sample (${oos.effect_strokes.toFixed(3)} strokes, ` +
        `below the ${retained.toFixed(3)} needed). Resolve as inconclusive.`,
    );
  }

  if (evidence.confounds_addressed.trim().length < 20) {
    return deny(
      `Confounds were declared at registration (${hypothesis.confounds.join("; ")}) and the verdict ` +
        `must address them or state plainly that it could not. Supply confounds_addressed.`,
    );
  }

  return allow;
}

/**
 * Confidence label from the evidence.
 *
 * Derived rather than chosen by the model, so that "strong" always means the
 * same thing across a season. Every line in beliefs.md carries one.
 */
export function confidenceFor(
  hypothesis: HypothesisRecord,
  evidence: ResolutionEvidence,
): "strong" | "moderate" | "tentative" {
  const floor = Math.max(hypothesis.threshold.n, SAMPLE_FLOORS[hypothesis.threshold.level]);
  const oosN = evidence.out_of_sample?.n ?? 0;
  const oosFloor = OUT_OF_SAMPLE_MIN[hypothesis.threshold.level];
  const bigEffect = Math.abs(evidence.effect_strokes) >= MIN_EFFECT_STROKES * 2;

  if (evidence.n >= floor * 2 && oosN >= oosFloor * 2 && bigEffect) return "strong";
  if (evidence.n >= floor * 1.5 && oosN >= oosFloor) return "moderate";
  return "tentative";
}

/**
 * Out-of-sample round ids for a hypothesis: everything visible now that was not
 * visible when it was registered.
 */
export function outOfSampleRounds(
  hypothesis: HypothesisRecord,
  allRoundIds: readonly string[],
): string[] {
  const basis = new Set(hypothesis.basis.round_ids);
  return allRoundIds.filter((id) => !basis.has(id));
}
