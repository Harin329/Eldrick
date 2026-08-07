import { beforeEach, describe, expect, it } from "vitest";
import { MemFs } from "./helpers/memfs.js";
import { createRunContext, type RunContext } from "../src/agent/context.js";
import {
  proposeInvestigationTool,
  registerHypothesisTool,
  resolveHypothesisTool,
  stopRunTool,
  notifyTool,
} from "../src/agent/tools.js";
import { readRegistry } from "../src/epistemics/hypothesis.js";
import { readOr } from "../src/data/store.js";
import { PATHS, experimentFile } from "../src/workspace/layout.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import { ingestAndReseal } from "../src/data/holdout.js";
import type { Env } from "../src/env.js";
import { MAX_DIGEST_WORDS, OUT_OF_SAMPLE_MIN } from "../src/config.js";

/**
 * End-to-end enforcement.
 *
 * The guardrail unit tests prove the rules are right; these prove the model
 * actually has to go through them. Everything here calls the same tool surface
 * the agent calls.
 */

const NOW = new Date("2026-08-14T02:00:00Z");

/** Invoke a tool the way the AI SDK does. */
async function call<T>(tool: { execute?: unknown }, input: T): Promise<any> {
  const execute = tool.execute as (input: T, options: unknown) => Promise<unknown>;
  return execute(input, { toolCallId: "test", messages: [] });
}

const VALID_REGISTRATION = {
  id: "2026-08-14-approach-dispersion-fatigue",
  statement: "Approach dispersion widens in the final six holes of walking rounds",
  prediction: "Mean proximity to hole on holes 13-18 is more than 15% worse than on 1-6",
  falsifier: "The difference is under 5%, or it reverses",
  data_required: "minimum 12 walking rounds with full shot logging",
  threshold: { level: "round" as const, n: 12 },
  confounds: ["hole difficulty differs", "scoring pressure", "recovery score"],
};

describe("coach tools", () => {
  let fs: MemFs;
  let ctx: RunContext;

  beforeEach(async () => {
    fs = new MemFs();
    await seedWorkspace(fs);
    ctx = createRunContext({
      runId: "test",
      fs,
      env: {} as Env,
      now: NOW,
    });
  });

  describe("stopRun", () => {
    it("marks the run stopped", async () => {
      const result = await call(stopRunTool(ctx), { reason: "no new rounds since 2026-08-02" });
      expect(result.stopped).toBe(true);
      expect(ctx.stop?.reason).toBe("no new rounds since 2026-08-02");
    });
  });

  describe("proposeInvestigation", () => {
    it("records a proposal so GENERATE can run", async () => {
      await call(proposeInvestigationTool(ctx), {
        reason: "Six new rounds show a putting pattern no open hypothesis covers at all",
      });
      expect(ctx.proposal).toBeDefined();
    });
  });

  describe("registerHypothesis", () => {
    it("writes the pre-registration to disk before any analysis exists", async () => {
      const result = await call(registerHypothesisTool(ctx), VALID_REGISTRATION);

      expect(result.registered).toBe(true);

      // The registration must be durable at the moment the tool returns — this
      // is the whole point of pre-registration.
      const onDisk = await readOr(
        fs,
        experimentFile(VALID_REGISTRATION.id, "hypothesis.json"),
        "",
      );
      expect(onDisk).not.toBe("");
      expect(JSON.parse(onDisk).prediction).toBe(VALID_REGISTRATION.prediction);

      const registry = await readRegistry(fs);
      expect(registry.hypotheses).toHaveLength(1);
      expect(registry.hypotheses[0]?.status).toBe("open");
    });

    it("snapshots the visible rounds as the evidence basis", async () => {
      await ingestAndReseal(
        fs,
        {
          rounds: [
            { round_id: "r1", date: "2026-07-01", score: "72" },
            { round_id: "r2", date: "2026-07-08", score: "74" },
            { round_id: "r3", date: "2026-07-15", score: "71" },
            { round_id: "r4", date: "2026-07-22", score: "70" },
          ],
          shots: [],
        },
        NOW,
        3,
      );

      await call(registerHypothesisTool(ctx), VALID_REGISTRATION);
      const registry = await readRegistry(fs);

      // Only the unsealed round is in the basis; the three sealed rounds are
      // invisible, which is what makes the later out-of-sample check real.
      expect(registry.hypotheses[0]?.basis.round_ids).toEqual(["r1"]);
    });

    it("enforces the one-per-run limit", async () => {
      await call(registerHypothesisTool(ctx), VALID_REGISTRATION);
      const second = await call(registerHypothesisTool(ctx), {
        ...VALID_REGISTRATION,
        id: "2026-08-14-something-else",
      });

      expect(second.registered).toBe(false);
      expect(second.error).toMatch(/per run/);
      expect((await readRegistry(fs)).hypotheses).toHaveLength(1);
    });

    it("refuses a threshold under the sample floor", async () => {
      const result = await call(registerHypothesisTool(ctx), {
        ...VALID_REGISTRATION,
        threshold: { level: "round" as const, n: 3 },
      });
      expect(result.registered).toBe(false);
      expect(result.error).toMatch(/floor/);
    });

    it("renders hypotheses.md from the registry", async () => {
      await call(registerHypothesisTool(ctx), VALID_REGISTRATION);
      const markdown = await readOr(fs, PATHS.notes.hypotheses, "");
      expect(markdown).toContain(VALID_REGISTRATION.id);
      expect(markdown).toContain("Open (1)");
    });
  });

  describe("resolveHypothesis", () => {
    async function register() {
      await call(registerHypothesisTool(ctx), VALID_REGISTRATION);
      ctx.registeredThisRun = 0; // resolution happens on a later run
    }

    const goodEvidence = {
      id: VALID_REGISTRATION.id,
      n: 14,
      effect_strokes: 0.4,
      out_of_sample: { n: OUT_OF_SAMPLE_MIN.round, effect_strokes: 0.3 },
      confounds_addressed:
        "Hole difficulty was par-adjusted; pressure could not be separated from fatigue.",
      summary: "Permutation test over 14 walking rounds, 10k iterations.",
    };

    it("promotes a confirmation that clears every hurdle", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        verdict: "confirmed" as const,
      });

      expect(result.resolved).toBe(true);
      expect(result.promoted_to_beliefs).toBe(true);

      const beliefs = await readOr(fs, PATHS.notes.beliefs, "");
      expect(beliefs).toContain("n=14 rounds");
      expect(beliefs).toContain("+0.40 strokes");
      expect(beliefs).toMatch(/\*\*\[(strong|moderate|tentative)\]\*\*/);
    });

    it("refuses to confirm without an out-of-sample result", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        out_of_sample: undefined,
        verdict: "confirmed" as const,
      });

      expect(result.resolved).toBe(false);
      expect(result.error).toMatch(/not formed from/);

      // Nothing was written — the hypothesis stays open.
      const registry = await readRegistry(fs);
      expect(registry.hypotheses[0]?.status).toBe("open");
      expect(await readOr(fs, PATHS.notes.beliefs, "")).not.toContain("n=14");
    });

    it("refuses to confirm a trivially small effect", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        effect_strokes: 0.02,
        verdict: "confirmed" as const,
      });
      expect(result.resolved).toBe(false);
      expect(result.error).toMatch(/not actionable/);
    });

    it("writes a falsified hypothesis to retired.md, not beliefs.md", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        verdict: "falsified" as const,
        summary: "Difference was 2% and reversed on the back nine.",
      });

      expect(result.resolved).toBe(true);
      expect(result.promoted_to_beliefs).toBe(false);

      expect(await readOr(fs, PATHS.notes.retired, "")).toContain(VALID_REGISTRATION.id);
      expect(await readOr(fs, PATHS.notes.beliefs, "")).not.toContain(VALID_REGISTRATION.id);
    });

    it("accepts an inconclusive verdict without any promotion checks", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        out_of_sample: undefined,
        effect_strokes: 0.01,
        verdict: "inconclusive" as const,
        summary: "Effect too small to distinguish from noise at this sample size.",
      });
      expect(result.resolved).toBe(true);
      expect(result.promoted_to_beliefs).toBe(false);
    });

    it("writes a verdict.md into the experiment folder either way", async () => {
      await register();
      await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        verdict: "inconclusive" as const,
      });
      const verdict = await readOr(fs, experimentFile(VALID_REGISTRATION.id, "verdict.md"), "");
      expect(verdict).toContain("**Verdict:** inconclusive");
      expect(verdict).toContain("hole difficulty differs");
    });

    it("resolves a hypothesis exactly once", async () => {
      await register();
      await call(resolveHypothesisTool(ctx), { ...goodEvidence, verdict: "inconclusive" as const });
      const second = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        verdict: "confirmed" as const,
      });
      expect(second.resolved).toBe(false);
      expect(second.error).toMatch(/already/);
    });

    it("rejects an unknown id", async () => {
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        id: "2026-01-01-never-registered",
        verdict: "confirmed" as const,
      });
      expect(result.resolved).toBe(false);
      expect(result.error).toMatch(/No hypothesis/);
    });

    it("refuses to resolve below the data threshold", async () => {
      await register();
      const result = await call(resolveHypothesisTool(ctx), {
        ...goodEvidence,
        n: 5,
        verdict: "inconclusive" as const,
      });
      expect(result.resolved).toBe(false);
      expect(result.error).toMatch(/revisit at 12/);
    });
  });

  describe("notify", () => {
    it("rejects a digest over the word limit", async () => {
      const body = Array.from({ length: MAX_DIGEST_WORDS + 20 }, () => "word").join(" ");
      const result = await call(notifyTool(ctx), { title: "Nightly", body });
      expect(result.sent).toBe(false);
      expect(result.error).toMatch(/over the/);
    });

    it("logs the digest when no webhook is configured", async () => {
      const result = await call(notifyTool(ctx), { title: "Nightly", body: "Quiet night." });
      expect(result.sent).toBe(false);
      expect(result.note).toMatch(/no webhook|No NOTIFY_WEBHOOK_URL/i);
      expect(ctx.notified).toBe(true);
    });
  });
});
