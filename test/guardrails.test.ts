import { describe, expect, it } from "vitest";
import {
  HYPOTHESIS_LIMITS,
  MIN_EFFECT_STROKES,
  OUT_OF_SAMPLE_MIN,
  SAMPLE_FLOORS,
} from "../src/config.js";
import {
  checkPromotion,
  checkRegistration,
  checkRegistrationAllowed,
  checkResolvable,
  checkThreshold,
  confidenceFor,
  outOfSampleRounds,
} from "../src/epistemics/guardrails.js";
import type {
  HypothesisRecord,
  Registration,
  Registry,
  ResolutionEvidence,
} from "../src/epistemics/hypothesis.js";

const NOW = new Date("2026-08-14T02:00:00Z");

function registry(overrides: Partial<Registry> = {}): Registry {
  return { hypotheses: [], registrations: [], ...overrides };
}

function registration(overrides: Partial<Registration> = {}): Registration {
  return {
    id: "2026-08-14-approach-dispersion-fatigue",
    statement: "Approach dispersion widens in the final six holes of walking rounds",
    prediction: "Mean proximity to hole on holes 13-18 is more than 15% worse than on 1-6",
    falsifier: "The difference is under 5%, or it reverses",
    data_required: "minimum 12 walking rounds with full shot logging",
    threshold: { level: "round", n: 12 },
    confounds: ["hole difficulty differs", "scoring pressure", "recovery score"],
    ...overrides,
  };
}

function hypothesis(overrides: Partial<HypothesisRecord> = {}): HypothesisRecord {
  return {
    ...registration(),
    status: "open",
    registered: "2026-08-14",
    basis: { round_ids: ["r1", "r2", "r3"], as_of: NOW.toISOString() },
    ...overrides,
  };
}

function evidence(overrides: Partial<ResolutionEvidence> = {}): ResolutionEvidence {
  return {
    n: 14,
    effect_strokes: 0.4,
    out_of_sample: { n: OUT_OF_SAMPLE_MIN.round, effect_strokes: 0.3 },
    confounds_addressed:
      "Hole difficulty was controlled by comparing par-adjusted proximity; pressure could not be separated.",
    summary: "Permutation test over 14 walking rounds.",
    ...overrides,
  };
}

describe("hypothesis rate limits", () => {
  it("allows the first registration of a run", () => {
    expect(checkRegistrationAllowed(registry(), NOW, 0).ok).toBe(true);
  });

  it("blocks a second registration in the same run", () => {
    const check = checkRegistrationAllowed(registry(), NOW, HYPOTHESIS_LIMITS.perRun);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/per run/);
  });

  it("blocks a third registration inside seven days", () => {
    const recent = registry({
      registrations: [
        new Date(NOW.getTime() - 86_400_000).toISOString(),
        new Date(NOW.getTime() - 3 * 86_400_000).toISOString(),
      ],
    });
    const check = checkRegistrationAllowed(recent, NOW, 0);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/per week/);
  });

  it("lets registrations older than a week fall out of the window", () => {
    const old = registry({
      registrations: [
        new Date(NOW.getTime() - 8 * 86_400_000).toISOString(),
        new Date(NOW.getTime() - 30 * 86_400_000).toISOString(),
      ],
    });
    expect(checkRegistrationAllowed(old, NOW, 0).ok).toBe(true);
  });

  it("ignores unparseable timestamps rather than throwing", () => {
    const broken = registry({ registrations: ["not-a-date", "also-bad"] });
    expect(checkRegistrationAllowed(broken, NOW, 0).ok).toBe(true);
  });
});

describe("registration validation", () => {
  it("rejects a threshold below the sample floor", () => {
    const check = checkThreshold(registration({ threshold: { level: "round", n: 4 } }));
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toContain(String(SAMPLE_FLOORS.round));
  });

  it("accepts a threshold at the floor", () => {
    expect(checkThreshold(registration({ threshold: { level: "shot", n: SAMPLE_FLOORS.shot } })).ok).toBe(
      true,
    );
  });

  it("rejects a duplicate id", () => {
    const existing = registry({ hypotheses: [hypothesis()] });
    const check = checkRegistration(existing, registration(), NOW, 0);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/already exists/);
  });
});

describe("checkResolvable", () => {
  it("refuses below the threshold and names the number to wait for", () => {
    const check = checkResolvable(hypothesis(), 9);
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/revisit at 12/);
  });

  it("allows resolution once the threshold is met", () => {
    expect(checkResolvable(hypothesis(), 12).ok).toBe(true);
  });

  it("uses the sample floor when a hypothesis declared a lower threshold", () => {
    // checkThreshold blocks this at registration, but resolution must not trust
    // that a record on disk was written by the current version of the rules.
    const sneaky = hypothesis({ threshold: { level: "round", n: 2 } });
    expect(checkResolvable(sneaky, 5).ok).toBe(false);
    expect(checkResolvable(sneaky, SAMPLE_FLOORS.round).ok).toBe(true);
  });
});

describe("promotion to beliefs.md", () => {
  it("promotes evidence that clears every hurdle", () => {
    expect(checkPromotion(hypothesis(), evidence()).ok).toBe(true);
  });

  it("blocks a sample below the floor", () => {
    const check = checkPromotion(hypothesis(), evidence({ n: 11 }));
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/below the floor/);
  });

  it("blocks a statistically real but tiny effect", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ effect_strokes: MIN_EFFECT_STROKES / 3 }),
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/not actionable/);
  });

  it("blocks a confirmation with no out-of-sample check", () => {
    const check = checkPromotion(hypothesis(), evidence({ out_of_sample: undefined }));
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/not formed from/);
  });

  it("blocks an out-of-sample set that is too small", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ out_of_sample: { n: 1, effect_strokes: 0.4 } }),
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/below the required/);
  });

  it("treats a reversal out of sample as falsification, not confirmation", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ out_of_sample: { n: 5, effect_strokes: -0.4 } }),
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/reverses/);
  });

  it("blocks an effect that all but vanishes out of sample", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ out_of_sample: { n: 5, effect_strokes: 0.01 } }),
    );
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/vanishes/);
  });

  it("allows a shrunken but surviving effect", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ effect_strokes: 0.5, out_of_sample: { n: 4, effect_strokes: 0.16 } }),
    );
    expect(check.ok).toBe(true);
  });

  it("requires the confounds to be addressed", () => {
    const check = checkPromotion(hypothesis(), evidence({ confounds_addressed: "n/a" }));
    expect(check.ok).toBe(false);
    if (!check.ok) expect(check.reason).toMatch(/confounds_addressed/);
  });

  it("handles a negative predicted direction symmetrically", () => {
    const check = checkPromotion(
      hypothesis(),
      evidence({ effect_strokes: -0.4, out_of_sample: { n: 5, effect_strokes: -0.3 } }),
    );
    expect(check.ok).toBe(true);
  });
});

describe("confidenceFor", () => {
  it("labels thin evidence tentative", () => {
    expect(confidenceFor(hypothesis(), evidence())).toBe("tentative");
  });

  it("labels a large well-replicated effect strong", () => {
    const label = confidenceFor(
      hypothesis(),
      evidence({
        n: SAMPLE_FLOORS.round * 3,
        effect_strokes: MIN_EFFECT_STROKES * 3,
        out_of_sample: { n: OUT_OF_SAMPLE_MIN.round * 3, effect_strokes: MIN_EFFECT_STROKES * 2 },
      }),
    );
    expect(label).toBe("strong");
  });

  it("labels the middle ground moderate", () => {
    const label = confidenceFor(
      hypothesis(),
      evidence({
        n: 20,
        effect_strokes: 0.2,
        out_of_sample: { n: OUT_OF_SAMPLE_MIN.round, effect_strokes: 0.18 },
      }),
    );
    expect(label).toBe("moderate");
  });
});

describe("outOfSampleRounds", () => {
  it("returns only rounds absent from the evidence basis", () => {
    const result = outOfSampleRounds(hypothesis(), ["r1", "r2", "r3", "r4", "r5"]);
    expect(result).toEqual(["r4", "r5"]);
  });

  it("returns nothing when no new rounds have arrived", () => {
    expect(outOfSampleRounds(hypothesis(), ["r1", "r2", "r3"])).toEqual([]);
  });
});
