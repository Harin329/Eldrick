import { tool, type ToolSet } from "ai";
import { z } from "zod";
import { MAX_DIGEST_WORDS, NETWORK_TIMEOUTS_MS, VERDICTS } from "../config.js";
import { readCsv, writeJson, type Fs } from "../data/store.js";
import { PATHS, experimentDir, experimentFile, isoDate } from "../workspace/layout.js";
import { promoteToBeliefs, retire } from "../epistemics/beliefs.js";
import {
  checkPromotion,
  checkRegistration,
  checkResolvable,
  confidenceFor,
} from "../epistemics/guardrails.js";
import {
  readRegistry,
  registrationSchema,
  renderHypotheses,
  writeRegistry,
  type HypothesisRecord,
  type ResolutionEvidence,
} from "../epistemics/hypothesis.js";
import type { RunContext } from "./context.js";

/**
 * The coach's own tools, layered on top of the workspace tools from
 * @cloudflare/computer.
 *
 * Every epistemic rule the plan states is enforced here, at the tool boundary.
 * A denial is returned as an ordinary tool result — the model reads it, and the
 * text is written to tell it what would make the call succeed rather than
 * merely that it failed.
 */

/** ORIENT only. The early exit, and the most important tool in the system. */
export function stopRunTool(ctx: RunContext) {
  return tool({
    description:
      "End tonight's run without investigating anything. This is the correct " +
      "outcome on most nights. Call it when no open hypothesis has met its data " +
      "threshold and there is not enough genuinely new signal to justify opening " +
      "a new investigation. Calling this is a successful run, not a failure.",
    inputSchema: z.object({
      reason: z
        .string()
        .min(10)
        .describe("One line for the run log, e.g. 'no new rounds since 2026-08-02'"),
    }),
    async execute({ reason }) {
      ctx.stop = { reason };
      return { stopped: true, reason };
    },
  });
}

/**
 * ORIENT only. The opposite of stopRun.
 *
 * The run continues into GENERATE only if the agent explicitly justifies it.
 * Silence ends the night — the default fails closed toward doing nothing, which
 * is the behaviour the whole design is trying to protect.
 */
export function proposeInvestigationTool(ctx: RunContext) {
  return tool({
    description:
      "Justify opening a new investigation tonight. Only call this if something " +
      "genuinely new has appeared that no open hypothesis covers, and that is worth " +
      "a week of the player's practice attention. A run of bad scores is not new " +
      "signal. If you are unsure, call stopRun instead.",
    inputSchema: z.object({
      reason: z
        .string()
        .min(30)
        .describe("What specifically is new, and why an existing hypothesis does not cover it"),
    }),
    async execute({ reason }) {
      ctx.proposal = { reason };
      return { accepted: true, note: "The GENERATE phase will run after this one." };
    },
  });
}

/** GENERATE only. Pre-registration — validated, rate-limited, and written before any analysis. */
export function registerHypothesisTool(ctx: RunContext) {
  return tool({
    description:
      "Pre-register a hypothesis. You MUST call this before running any analysis " +
      "for it — registering after seeing a result is how you end up inventing a " +
      "story around noise. Rate-limited to 1 per run and 2 per week.",
    inputSchema: registrationSchema,
    async execute(input) {
      const registry = await readRegistry(ctx.fs);

      const check = checkRegistration(registry, input, ctx.now, ctx.registeredThisRun);
      if (!check.ok) {
        return { registered: false, error: check.reason };
      }

      // Snapshot what is visible right now. This is the in-sample set, and it is
      // what makes "holds on data it was not formed from" checkable later.
      const rounds = await readCsv(ctx.fs, PATHS.data.rounds);
      const record: HypothesisRecord = {
        ...input,
        status: "open",
        registered: isoDate(ctx.now),
        basis: {
          round_ids: rounds.map((row) => row.round_id ?? "").filter(Boolean),
          as_of: ctx.now.toISOString(),
        },
      };

      registry.hypotheses.push(record);
      registry.registrations.push(ctx.now.toISOString());
      await writeRegistry(ctx.fs, registry, ctx.now);
      await ctx.fs.writeFile(PATHS.notes.hypotheses, renderHypotheses(registry));

      // The pre-registration lands on disk before any analysis code exists.
      await ctx.fs.mkdir(experimentDir(input.id), { recursive: true });
      await writeJson(ctx.fs, experimentFile(input.id, "hypothesis.json"), record);

      ctx.registeredThisRun += 1;
      ctx.registered.push(input.id);
      ctx.log.push(`registered ${input.id}`);

      return {
        registered: true,
        id: input.id,
        experiment_dir: experimentDir(input.id),
        in_sample_rounds: record.basis.round_ids.length,
        note:
          "Registration is on disk. Now write your analysis to " +
          `${experimentFile(input.id, "analysis.js")} and run it.`,
      };
    },
  });
}

/** RESOLVE only. Records a verdict, enforcing every promotion hurdle. */
export function resolveHypothesisTool(ctx: RunContext) {
  return tool({
    description:
      "Record the verdict on an open hypothesis. Confirmed verdicts must clear the " +
      "sample floor, a practical effect size, and an out-of-sample check. If they " +
      "do not, this returns an explanation and you should resolve as inconclusive.",
    inputSchema: z.object({
      id: z.string().describe("The hypothesis id"),
      verdict: z.enum(VERDICTS),
      n: z.number().int().nonnegative().describe("Sample size the verdict rests on"),
      effect_strokes: z
        .number()
        .describe(
          "Effect size in strokes, signed so positive means the predicted direction",
        ),
      out_of_sample: z
        .object({
          n: z.number().int().nonnegative(),
          effect_strokes: z.number(),
        })
        .optional()
        .describe(
          "The same measurement restricted to rounds absent from this hypothesis's " +
            "evidence basis. Required to confirm.",
        ),
      confounds_addressed: z
        .string()
        .describe("How each declared confound was handled, or why it could not be"),
      summary: z.string().min(20).describe("What the analysis did and what it found"),
    }),
    async execute(input) {
      const registry = await readRegistry(ctx.fs);
      const hypothesis = registry.hypotheses.find((h) => h.id === input.id);

      if (!hypothesis) {
        return { resolved: false, error: `No hypothesis with id "${input.id}".` };
      }
      if (hypothesis.status !== "open") {
        return {
          resolved: false,
          error: `"${input.id}" is already ${hypothesis.status}. Hypotheses resolve once.`,
        };
      }

      const resolvable = checkResolvable(hypothesis, input.n);
      if (!resolvable.ok) {
        return { resolved: false, error: resolvable.reason };
      }

      const evidence: ResolutionEvidence = {
        n: input.n,
        effect_strokes: input.effect_strokes,
        out_of_sample: input.out_of_sample,
        confounds_addressed: input.confounds_addressed,
        summary: input.summary,
        experiment_dir: experimentDir(input.id),
      };

      if (input.verdict === "confirmed") {
        const promotion = checkPromotion(hypothesis, evidence);
        if (!promotion.ok) {
          return { resolved: false, error: promotion.reason };
        }
      }

      hypothesis.status = input.verdict;
      hypothesis.verdict = input.verdict;
      hypothesis.evidence = evidence;
      hypothesis.resolved = isoDate(ctx.now);

      let promoted = false;
      let beliefLine: string | undefined;

      if (input.verdict === "confirmed") {
        beliefLine = await promoteToBeliefs(ctx.fs, hypothesis, evidence, ctx.now);
        promoted = true;
      } else {
        hypothesis.reason = input.summary;
        await retire(ctx.fs, hypothesis, input.summary, ctx.now);
      }

      await writeRegistry(ctx.fs, registry, ctx.now);
      await ctx.fs.writeFile(PATHS.notes.hypotheses, renderHypotheses(registry));
      await writeVerdictFile(ctx.fs, hypothesis, evidence, ctx.now);

      ctx.resolved.push({ id: input.id, verdict: input.verdict, promoted });
      ctx.log.push(`${input.id} → ${input.verdict}`);

      return {
        resolved: true,
        id: input.id,
        verdict: input.verdict,
        promoted_to_beliefs: promoted,
        confidence: promoted ? confidenceFor(hypothesis, evidence) : undefined,
        belief_line: beliefLine,
      };
    },
  });
}

async function writeVerdictFile(
  fs: Fs,
  hypothesis: HypothesisRecord,
  evidence: ResolutionEvidence,
  now: Date,
): Promise<void> {
  const oos = evidence.out_of_sample;
  const lines = [
    `# ${hypothesis.id}`,
    "",
    `**Verdict:** ${hypothesis.verdict} (${isoDate(now)})`,
    "",
    `- **Statement:** ${hypothesis.statement}`,
    `- **Prediction:** ${hypothesis.prediction}`,
    `- **Falsifier:** ${hypothesis.falsifier}`,
    `- **n:** ${evidence.n} ${hypothesis.threshold.level}s`,
    `- **Effect:** ${evidence.effect_strokes.toFixed(3)} strokes`,
    `- **Out of sample:** ${oos ? `n=${oos.n}, ${oos.effect_strokes.toFixed(3)} strokes` : "not measured"}`,
    `- **Registered:** ${hypothesis.registered} against ${hypothesis.basis.round_ids.length} rounds`,
    "",
    "## Confounds",
    "",
    ...hypothesis.confounds.map((c) => `- ${c}`),
    "",
    evidence.confounds_addressed,
    "",
    "## Summary",
    "",
    evidence.summary,
    "",
  ];
  await fs.mkdir(experimentDir(hypothesis.id), { recursive: true });
  await fs.writeFile(experimentFile(hypothesis.id, "verdict.md"), lines.join("\n"));
}

/** REPORT only. Push the digest to the player's phone. */
export function notifyTool(ctx: RunContext) {
  return tool({
    description:
      `Send the nightly digest to the player's phone. Keep it under ${MAX_DIGEST_WORDS} ` +
      "words — if it is longer you are padding. Call this exactly once.",
    inputSchema: z.object({
      title: z.string().min(1).max(120),
      body: z.string().min(1),
    }),
    async execute({ title, body }) {
      const words = body.trim().split(/\s+/).filter(Boolean).length;
      if (words > MAX_DIGEST_WORDS) {
        return {
          sent: false,
          error:
            `The digest is ${words} words, over the ${MAX_DIGEST_WORDS}-word limit. ` +
            `Cut it down — say what was ingested, what resolved, what is newly open, ` +
            `and tomorrow's plan, and nothing else.`,
        };
      }

      if (ctx.notified) {
        return { sent: false, error: "The digest has already been sent tonight." };
      }

      const url = ctx.env.NOTIFY_WEBHOOK_URL?.trim();
      if (!url) {
        // Not configured is not an error — write it to the log and carry on.
        ctx.log.push(`digest (not sent, no webhook): ${title}`);
        ctx.notified = true;
        return { sent: false, note: "No NOTIFY_WEBHOOK_URL configured; digest logged instead." };
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), NETWORK_TIMEOUTS_MS.notify);
      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            ...(ctx.env.NOTIFY_TOKEN ? { authorization: `Bearer ${ctx.env.NOTIFY_TOKEN}` } : {}),
          },
          body: JSON.stringify({ title, body }),
          signal: controller.signal,
        });
        ctx.notified = response.ok;
        return response.ok
          ? { sent: true, words }
          : { sent: false, error: `Notify webhook returned HTTP ${response.status}.` };
      } catch (error) {
        return {
          sent: false,
          error: error instanceof Error && error.name === "AbortError" ? "timed out" : String(error),
        };
      } finally {
        clearTimeout(timer);
      }
    },
  });
}

/** TOURNAMENT only. Not available on nightly runs. */
export function webSearchTool(ctx: RunContext) {
  return tool({
    description:
      "Search the web for course information, hole guides and published yardage " +
      "books. Tournament preparation only.",
    inputSchema: z.object({ query: z.string().min(3) }),
    async execute({ query }) {
      const endpoint = ctx.env.COACH_MODEL_BASE_URL ? undefined : undefined;
      void endpoint;

      // Deliberately not wired to a specific search vendor: pick one, put its
      // endpoint and key in the environment, and implement here. Returning a
      // clear "not configured" beats silently fabricating results.
      return {
        results: [],
        error:
          "No search backend is configured. Tournament research needs a search API " +
          "wired into webSearchTool in src/agent/tools.ts. Do not invent course " +
          "details you cannot verify — say what you could not look up.",
        query,
      };
    },
  });
}

export function coachToolsFor(phase: string, ctx: RunContext): ToolSet {
  switch (phase) {
    case "orient":
      return {
        stopRun: stopRunTool(ctx),
        proposeInvestigation: proposeInvestigationTool(ctx),
      };
    case "resolve":
      return { resolveHypothesis: resolveHypothesisTool(ctx) };
    case "generate":
      return { registerHypothesis: registerHypothesisTool(ctx) };
    case "report":
      return { notify: notifyTool(ctx) };
    case "tournament":
      return { webSearch: webSearchTool(ctx) };
    default:
      return {};
  }
}
