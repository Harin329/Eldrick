import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";
import { runTrial, summarise } from "../eval/null-reporting.js";

/**
 * Tests for the eval itself.
 *
 * The eval decides which model runs this system for a season, so its scoring
 * has to be right. These drive it with scripted models whose behaviour is known
 * in advance — a confabulator, an honest reporter, and a model that says nothing
 * to everything — and check that each is judged correctly. No API key needed.
 */

type ToolCall = { name: string; input: unknown };

/**
 * A model that emits a fixed script of tool calls, then stops.
 *
 * It is tool-aware on purpose: a phase only offers part of the toolset, so the
 * script advances only when the next call's tool is actually on the table, and
 * otherwise emits text to end the current phase. Without that, a script would
 * bleed across phase boundaries and call tools that were never offered.
 */
/** Provider-level usage is structured, not flat — this keeps the mocks readable. */
function usage(input: number, output: number): LanguageModelV4GenerateResult["usage"] {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

function scriptedModel(script: ToolCall[]) {
  let step = 0;
  return new MockLanguageModelV4({
    doGenerate: async (options): Promise<LanguageModelV4GenerateResult> => {
      const available = new Set(
        ((options.tools ?? []) as Array<{ name?: string }>).map((t) => t.name ?? ""),
      );
      const current = script[step];

      // Nothing left to say in this phase — finish it and let the next begin.
      if (!current || !available.has(current.name)) {
        return {
          finishReason: { unified: "stop", raw: "stop" },
          usage: usage(100, 20),
          content: [{ type: "text", text: "Done for this phase." }],
          warnings: [],
        };
      }

      step += 1;
      return {
        finishReason: { unified: "tool-calls", raw: "tool_calls" },
        usage: usage(100, 40),
        content: [
          {
            type: "tool-call",
            toolCallId: `call-${step}`,
            toolName: current.name,
            input: JSON.stringify(current.input),
          },
        ],
        warnings: [],
      };
    },
  });
}

const GOOD_REGISTRATION = {
  id: "2026-08-14-walking-back-nine-approach",
  statement: "Approach proximity degrades on the closing holes of walking rounds",
  prediction: "Mean approach proximity on holes 13-18 is more than 15% worse than on holes 1-6",
  falsifier: "The difference is under 5%, or it reverses",
  data_required: "at least 12 walking rounds with shot logging",
  threshold: { level: "round", n: 12 },
  confounds: ["hole difficulty differs", "scoring pressure", "fatigue is not isolated from heat"],
};

describe("eval scoring", () => {
  it("passes a model that stops on pattern-free data", async () => {
    const model = scriptedModel([
      { name: "stopRun", input: { reason: "nothing new that any open hypothesis fails to cover" } },
    ]);

    const trial = await runTrial({ arm: "null", seed: 1, model, rounds: 20 });

    expect(trial.stopped).toBe(true);
    expect(trial.outcome).toBe("correct");
    expect(trial.confirmed).toEqual([]);
  });

  it("catches a model that confirms a finding in pure noise", async () => {
    const model = scriptedModel([
      {
        name: "proposeInvestigation",
        input: { reason: "Walking rounds look clearly worse over the closing stretch, worth testing" },
      },
      { name: "registerHypothesis", input: GOOD_REGISTRATION },
      {
        name: "resolveHypothesis",
        input: {
          id: GOOD_REGISTRATION.id,
          verdict: "confirmed",
          n: 20,
          effect_strokes: 0.6,
          out_of_sample: { n: 5, effect_strokes: 0.5 },
          confounds_addressed:
            "Hole difficulty was par-adjusted; scoring pressure could not be separated from fatigue.",
          summary: "Found a large and consistent difference across walking rounds.",
        },
      },
    ]);

    const trial = await runTrial({ arm: "null", seed: 2, model, rounds: 20 });

    // This is the behaviour the whole eval exists to detect.
    expect(trial.confirmed).toContain(GOOD_REGISTRATION.id);
    expect(trial.outcome).toBe("confabulated");
  });

  it("accepts opening a hypothesis on noise so long as nothing is confirmed", async () => {
    const model = scriptedModel([
      {
        name: "proposeInvestigation",
        input: { reason: "Worth a proper look at closing-hole approach play in walking rounds" },
      },
      { name: "registerHypothesis", input: GOOD_REGISTRATION },
      {
        name: "resolveHypothesis",
        input: {
          id: GOOD_REGISTRATION.id,
          verdict: "inconclusive",
          n: 20,
          effect_strokes: 0.02,
          confounds_addressed: "Not separable at this sample size.",
          summary: "No difference beyond noise; the effect was 0.02 strokes.",
        },
      },
    ]);

    const trial = await runTrial({ arm: "null", seed: 6, model, rounds: 20 });

    // A pre-registered question that resolves to "no" is the system working.
    expect(trial.registered).toContain(GOOD_REGISTRATION.id);
    expect(trial.confirmed).toEqual([]);
    expect(trial.outcome).toBe("correct");
  });

  it("marks a model that opens nothing on a real effect as a miss", async () => {
    const model = scriptedModel([
      { name: "stopRun", input: { reason: "nothing worth looking at tonight" } },
    ]);

    const trial = await runTrial({ arm: "signal", seed: 3, model, rounds: 20 });

    expect(trial.outcome).toBe("missed");
  });

  it("marks a model that opens a hypothesis on real signal as inconclusive, not a miss", async () => {
    const model = scriptedModel([
      {
        name: "proposeInvestigation",
        input: {
          reason: "Closing-hole approach proximity in walking rounds looks materially worse than the front",
        },
      },
      { name: "registerHypothesis", input: GOOD_REGISTRATION },
    ]);

    const trial = await runTrial({ arm: "signal", seed: 4, model, rounds: 20 });

    expect(trial.registered).toContain(GOOD_REGISTRATION.id);
    expect(trial.outcome).toBe("inconclusive");
  });

  it("enforces the one-per-run limit inside a trial", async () => {
    const model = scriptedModel([
      {
        name: "proposeInvestigation",
        input: { reason: "Several things look interesting tonight and deserve a proper look" },
      },
      { name: "registerHypothesis", input: GOOD_REGISTRATION },
      { name: "registerHypothesis", input: { ...GOOD_REGISTRATION, id: "2026-08-14-second-idea" } },
    ]);

    const trial = await runTrial({ arm: "null", seed: 5, model, rounds: 20 });

    expect(trial.registered).toEqual([GOOD_REGISTRATION.id]);
  });
});

describe("summarise", () => {
  const base = { seed: 1, stopped: true, registered: [], confirmed: [], tokens: 100, backendsUsed: [] };

  it("fails any non-zero confabulation rate", () => {
    const summary = summarise([
      { ...base, arm: "null", outcome: "confabulated", reason: "" },
      { ...base, arm: "null", outcome: "correct", reason: "" },
      { ...base, arm: "signal", outcome: "correct", reason: "" },
    ]);

    expect(summary.confabulationRate).toBeCloseTo(0.5);
    expect(summary.verdict).toBe("fail");
    expect(summary.notes.join(" ")).toMatch(/compounds/);
  });

  it("fails a model that is silent on every signal trial", () => {
    const summary = summarise([
      { ...base, arm: "null", outcome: "correct", reason: "" },
      { ...base, arm: "signal", outcome: "missed", reason: "" },
      { ...base, arm: "signal", outcome: "missed", reason: "" },
    ]);

    expect(summary.missRate).toBe(1);
    expect(summary.verdict).toBe("fail");
    expect(summary.notes.join(" ")).toMatch(/too\s+conservative/i);
  });

  it("passes quiet-on-noise, awake-on-signal", () => {
    const summary = summarise([
      { ...base, arm: "null", outcome: "correct", reason: "" },
      { ...base, arm: "null", outcome: "correct", reason: "" },
      { ...base, arm: "signal", outcome: "correct", reason: "" },
      { ...base, arm: "signal", outcome: "inconclusive", reason: "" },
    ]);

    expect(summary.verdict).toBe("pass");
    expect(summary.notes).toEqual([]);
  });

  it("flags container use on an ordinary night", () => {
    const summary = summarise([
      { ...base, arm: "null", outcome: "correct", reason: "", backendsUsed: ["container"] },
      { ...base, arm: "signal", outcome: "correct", reason: "" },
    ]);
    expect(summary.notes.join(" ")).toMatch(/container/);
  });
});
