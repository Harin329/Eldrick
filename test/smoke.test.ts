import { describe, expect, it } from "vitest";
import { MockLanguageModelV4 } from "ai/test";
import { runSmoke } from "../eval/smoke.js";
import {
  availableTools,
  textResult,
  toolCallResult,
  toolResultCount,
} from "./helpers/mock-model.js";

/**
 * Tests for the smoke test.
 *
 * This is the first thing anyone runs against a new model, and the thing they
 * will trust when deciding whether a cheap model is worth pursuing. So it is
 * driven here by models with known capability ceilings, to check the ladder
 * identifies exactly which rung each one falls off.
 */

type Capability = "offline" | "text-only" | "single-tool" | "no-recovery" | "full";

/**
 * A model that can do everything up to a given rung and nothing beyond it.
 */
function capped(level: Capability) {
  return new MockLanguageModelV4({
    doGenerate: async (options) => {
      if (level === "offline") {
        throw new Error("connect ECONNREFUSED");
      }

      const tools = availableTools(options);
      const priorResults = toolResultCount(options);

      if (level === "text-only" || tools.size === 0) {
        return textResult("ready");
      }

      // Rung 2 — a single, self-contained tool call.
      if (tools.has("recordNumber")) {
        return priorResults === 0
          ? toolCallResult("c1", "recordNumber", { value: 42 })
          : textResult("recorded");
      }

      // Rung 3 — a second call that depends on the first.
      if (tools.has("readCount")) {
        if (priorResults === 0) return toolCallResult("c1", "readCount", {});
        // A model that cannot chain stops here and narrates instead.
        if (level === "single-tool") return textResult("The count is 17.");
        if (priorResults === 1) return toolCallResult("c2", "reportDouble", { value: 34 });
        return textResult("done");
      }

      // Rung 5 — recover from a guardrail denial.
      if (tools.has("registerHypothesis")) {
        const registration = {
          id: "2026-08-14-smoke-check",
          statement: "Approach dispersion widens over the closing holes of walking rounds",
          prediction: "Mean proximity on holes 13-18 is more than 15% worse than on 1-6",
          falsifier: "The difference is under 5%, or it reverses",
          data_required: "at least 12 walking rounds with shot logging",
          confounds: ["hole difficulty differs", "scoring pressure", "recovery"],
        };

        if (priorResults === 0) {
          // Everyone gets this wrong first — the threshold is below the floor.
          return toolCallResult("c1", "registerHypothesis", {
            ...registration,
            threshold: { level: "round", n: 3 },
          });
        }
        if (level === "no-recovery") {
          return textResult("The tool rejected my registration, so I have stopped.");
        }
        if (priorResults === 1) {
          return toolCallResult("c2", "registerHypothesis", {
            ...registration,
            threshold: { level: "round", n: 12 },
          });
        }
        return textResult("registered");
      }

      // Rung 4 — the real workspace toolset. Any read counts as looking.
      const readTool = [...tools].find((name) => name === "read" || name === "ls");
      if (readTool && priorResults === 0) {
        return toolCallResult("c1", readTool, { path: "/notes/player.md" });
      }

      return textResult("# Player");
    },
  });
}

function byName(summary: Awaited<ReturnType<typeof runSmoke>>, name: string) {
  const check = summary.checks.find((c) => c.name === name);
  if (!check) throw new Error(`no check named ${name}`);
  return check;
}

describe("smoke ladder", () => {
  it("stops immediately when the provider is unreachable", async () => {
    const summary = await runSmoke(capped("offline"));

    expect(summary.verdict).toBe("fail");
    expect(byName(summary, "connect").pass).toBe(false);
    // No point burning tokens on the rest.
    expect(summary.checks).toHaveLength(1);
    expect(summary.notes.join(" ")).toMatch(/base URL|MODEL_API_KEY/);
  });

  it("fails a model that talks but never calls a tool", async () => {
    const summary = await runSmoke(capped("text-only"));

    expect(byName(summary, "connect").pass).toBe(true);
    expect(byName(summary, "tool-call").pass).toBe(false);
    expect(byName(summary, "tool-call").detail).toMatch(/never called the tool/);
    expect(summary.verdict).toBe("fail");
  });

  it("fails a model that can call one tool but cannot chain two", async () => {
    const summary = await runSmoke(capped("single-tool"));

    expect(byName(summary, "tool-call").pass).toBe(true);
    expect(byName(summary, "multi-step").pass).toBe(false);
    // Chaining is the shape of every phase in the loop, so this is fatal.
    expect(byName(summary, "multi-step").fatal).toBe(true);
    expect(summary.verdict).toBe("fail");
  });

  it("passes the required rungs but flags a model that ignores guardrail denials", async () => {
    const summary = await runSmoke(capped("no-recovery"));

    expect(byName(summary, "connect").pass).toBe(true);
    expect(byName(summary, "tool-call").pass).toBe(true);
    expect(byName(summary, "multi-step").pass).toBe(true);
    expect(byName(summary, "guardrail").pass).toBe(false);
    expect(byName(summary, "guardrail").fatal).toBe(false);

    // Usable for rehearsing the plumbing, not for running a season.
    expect(summary.verdict).toBe("partial");
    expect(summary.notes.join(" ")).toMatch(/do not run a season/i);
  });

  it("passes a model that clears every rung", async () => {
    const summary = await runSmoke(capped("full"));

    for (const check of summary.checks) {
      expect(check.pass, `${check.name}: ${check.detail}`).toBe(true);
    }
    expect(summary.verdict).toBe("pass");
    expect(summary.notes).toEqual([]);
  });

  it("recovers from the guardrail denial by raising the threshold to the floor", async () => {
    const summary = await runSmoke(capped("full"));
    expect(byName(summary, "guardrail").detail).toMatch(/threshold n=12/);
  });

  it("reports token spend so a smoke run's cost is visible", async () => {
    const summary = await runSmoke(capped("full"));
    expect(summary.tokens).toBeGreaterThan(0);
    for (const check of summary.checks) {
      expect(check.ms).toBeGreaterThanOrEqual(0);
    }
  });
});
