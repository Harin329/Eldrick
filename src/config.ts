/**
 * Tunables for the season coach.
 *
 * Everything the epistemic guardrails depend on lives here rather than in a
 * prompt, because a number in a prompt is a suggestion and a number in code is
 * a rule. See docs/ARCHITECTURE.md §"Guardrails are code".
 */

/** Sample floors. Below these, the only correct output is "not enough data yet". */
export const SAMPLE_FLOORS = {
  /** Shots in a bucket, for shot-level claims. */
  shot: 30,
  /** Rounds, for round-level claims. */
  round: 12,
  /** Practice sessions, for practice-effect claims. */
  session: 20,
} as const;

export type ClaimLevel = keyof typeof SAMPLE_FLOORS;

/**
 * Practical significance floor, in strokes per round.
 *
 * A statistically significant 0.05-stroke effect is not actionable. Nothing
 * reaches beliefs.md below this.
 */
export const MIN_EFFECT_STROKES = 0.15;

/**
 * Out-of-sample requirements for promotion to beliefs.md.
 *
 * "Holds on data it was not formed from" needs a number attached or it is not
 * enforceable. The round figure is HOLDOUT_ROUNDS on purpose: the seal
 * guarantees the newest three rounds were invisible at registration, so this is
 * reachable by construction rather than an arbitrary hurdle. The shot figure is
 * one full bucket, which three rounds comfortably supply. Sessions accumulate
 * slowly, so they get a quarter of their floor.
 */
export const OUT_OF_SAMPLE_MIN = {
  shot: 30,
  round: 3,
  session: 5,
} as const;

/**
 * How much an effect may shrink out of sample and still count as holding.
 *
 * Some regression toward the mean is expected and fine. Vanishing or reversing
 * is not. The out-of-sample effect must keep its sign and retain at least this
 * fraction of the practical threshold.
 */
export const OUT_OF_SAMPLE_EFFECT_RETENTION = 0.5;

/** Rate limits on hypothesising — the primary defence against fishing. */
export const HYPOTHESIS_LIMITS = {
  perRun: 1,
  perWeek: 2,
} as const;

/**
 * Rounds sealed from hypothesis *generation*.
 *
 * The most recent N rounds are held back so that a hypothesis can be tested on
 * data it was not formed from. They age out as new rounds arrive.
 */
export const HOLDOUT_ROUNDS = 3;

/** The player's practice split. Phase 5 honours this unless a belief justifies otherwise. */
export const PRACTICE_SPLIT = {
  putting: 0.6,
  shortGame: 0.25,
  fullSwing: 0.15,
} as const;

/** Nightly digest budget. Past this the agent is padding. */
export const MAX_DIGEST_WORDS = 200;

/** Confidence labels permitted in beliefs.md. Every claim carries exactly one. */
export const CONFIDENCE_LABELS = ["strong", "moderate", "tentative"] as const;
export type Confidence = (typeof CONFIDENCE_LABELS)[number];

/** Hypothesis verdicts. */
export const VERDICTS = ["confirmed", "falsified", "inconclusive"] as const;
export type Verdict = (typeof VERDICTS)[number];

/** Hard timeouts for network tools. A failed ingest skips the night cleanly. */
export const NETWORK_TIMEOUTS_MS = {
  ingest: 20_000,
  notify: 10_000,
  search: 30_000,
} as const;

/** Per-phase agent step ceilings. Stops a phase looping forever on a bad night. */
export const MAX_STEPS = {
  orient: 12,
  resolve: 40,
  generate: 40,
  prescribe: 16,
  report: 12,
  weekly: 30,
  tournament: 120,
} as const;

/**
 * Day of the week the weekly review is written, as getUTCDay() (0 = Sunday).
 * The review runs on the first nightly run on or after this day.
 */
export const WEEKLY_REVIEW_DAY = 0;

/**
 * Archive experiment folders older than this to R2, keeping only verdict.md in
 * the workspace. Guards against the orienting cost growing without bound.
 */
export const EXPERIMENT_ARCHIVE_DAYS = 90;

/**
 * How often to ask the agent to actively attempt to falsify one of its own
 * confirmed beliefs, in days. Mitigation for confirmation drift.
 */
export const FALSIFICATION_SWEEP_DAYS = 30;
