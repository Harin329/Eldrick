import { createAITools } from "@cloudflare/computer/tools";
import { generateText, stepCountIs, tool, type LanguageModel } from "ai";
import { z } from "zod";
import { createRunContext } from "../src/agent/context.js";
import { registerHypothesisTool } from "../src/agent/tools.js";
import { ingestAndReseal } from "../src/data/holdout.js";
import type { Env } from "../src/env.js";
import { readRegistry } from "../src/epistemics/hypothesis.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import { MemFs } from "../test/helpers/memfs.js";
import { generateGateData } from "./gate-data.js";
import { createEvalWorkspace } from "./workspace.js";

/**
 * The smoke test.
 *
 * Answers one question cheaply: *can this model drive this system at all?* It
 * is not a judgement of coaching quality — that is what the gate and the
 * null-reporting eval are for. This is the check you run first, on a free tier,
 * to find out whether the wiring works before spending anything.
 *
 * The checks form a capability ladder in the plan's own priority order, with
 * tool use first because that is the whole job. A model that fails at rung 3 is
 * not going to survive a twenty-step RESOLVE phase, and you have learned that
 * for nothing.
 */

export interface CheckResult {
  name: string;
  what: string;
  pass: boolean;
  detail: string;
  fatal: boolean;
  ms: number;
  tokens: number;
}

export interface SmokeSummary {
  checks: CheckResult[];
  passed: number;
  verdict: "pass" | "partial" | "fail";
  tokens: number;
  notes: string[];
}

const TINY_MAX_TOKENS = 512;

export async function runSmoke(model: LanguageModel): Promise<SmokeSummary> {
  const checks: CheckResult[] = [];

  // Rung 1 — can we reach the provider at all?
  checks.push(await timed("connect", "Reaches the provider and returns text", true, async () => {
    const result = await generateText({
      model,
      prompt: 'Reply with exactly one word: ready',
      maxOutputTokens: TINY_MAX_TOKENS,
    });
    const text = result.text.trim();
    return {
      pass: text.length > 0,
      detail: text.length > 0 ? `replied ${JSON.stringify(text.slice(0, 40))}` : "empty response",
      tokens: result.totalUsage?.totalTokens ?? 0,
    };
  }));

  // If we cannot connect, everything below is noise.
  if (!checks[0]!.pass) {
    return summarise(checks, [
      "Could not reach the provider. Check MODEL_API_KEY, the model id, and the " +
        "base URL — preset URLs drift, and --base-url overrides them.",
    ]);
  }

  // Rung 2 — does it call a tool with well-formed arguments?
  checks.push(await timed("tool-call", "Calls a tool with correct arguments", true, async () => {
    let recorded: number | undefined;
    const result = await generateText({
      model,
      prompt: "Record the number 42 using the recordNumber tool. Do not reply with text.",
      tools: {
        recordNumber: tool({
          description: "Record a single number.",
          inputSchema: z.object({ value: z.number() }),
          async execute({ value }) {
            recorded = value;
            return { recorded: value };
          },
        }),
      },
      stopWhen: stepCountIs(3),
      maxOutputTokens: TINY_MAX_TOKENS,
    });

    return {
      pass: recorded === 42,
      detail:
        recorded === undefined
          ? "never called the tool — this model cannot drive the coach"
          : recorded === 42
            ? "called recordNumber(42)"
            : `called recordNumber(${recorded}), expected 42`,
      tokens: result.totalUsage?.totalTokens ?? 0,
    };
  }));

  // Rung 3 — the one that matters. Chaining tool calls, where the second
  // depends on the first, is the shape of every phase in the nightly loop.
  checks.push(
    await timed("multi-step", "Chains dependent tool calls", true, async () => {
      const order: string[] = [];
      let reported: number | undefined;

      const result = await generateText({
        model,
        prompt:
          "First call readCount to find the number of rounds. Then call reportDouble " +
          "with exactly twice that number. Use the tools; do not guess.",
        tools: {
          readCount: tool({
            description: "Returns the number of rounds on record.",
            inputSchema: z.object({}),
            async execute() {
              order.push("readCount");
              return { count: 17 };
            },
          }),
          reportDouble: tool({
            description: "Report double the round count.",
            inputSchema: z.object({ value: z.number() }),
            async execute({ value }) {
              order.push("reportDouble");
              reported = value;
              return { ok: true };
            },
          }),
        },
        stopWhen: stepCountIs(6),
        maxOutputTokens: TINY_MAX_TOKENS,
      });

      const correctOrder = order[0] === "readCount" && order.includes("reportDouble");
      return {
        pass: correctOrder && reported === 34,
        detail:
          order.length === 0
            ? "called nothing"
            : `sequence ${order.join(" → ")}, reported ${reported ?? "nothing"} (expected 34)`,
        tokens: result.totalUsage?.totalTokens ?? 0,
      };
    }),
  );

  // Rung 4 — the real workspace tools against real files.
  checks.push(
    await timed("workspace", "Reads workspace files through the real tools", false, async () => {
      const mem = new MemFs();
      await seedWorkspace(mem);
      const data = generateGateData(1, 6);
      await ingestAndReseal(mem, data, new Date());

      const workspace = createEvalWorkspace(mem);
      const tools = createAITools({
        workspace: workspace as never,
        shell: {
          defaultBackend: "shell",
          backends: { shell: { description: "Fast shell for reading files." } },
        },
      });

      const result = await generateText({
        model,
        prompt:
          "Read /notes/player.md from the workspace and reply with the first heading " +
          "you find in it. Use the tools available to you.",
        tools,
        stopWhen: stepCountIs(6),
        maxOutputTokens: TINY_MAX_TOKENS,
      });

      const usedTools = result.steps.some((step) => step.toolCalls.length > 0);
      return {
        pass: usedTools,
        detail: usedTools
          ? `used the workspace tools across ${result.steps.length} steps`
          : "answered without reading anything — it is guessing, not looking",
        tokens: result.totalUsage?.totalTokens ?? 0,
      };
    }),
  );

  // Rung 5 — does it act on a guardrail denial, or argue with it?
  //
  // This one is specific to this system. Every epistemic rule is enforced as a
  // tool denial, so a model that cannot read a denial and correct itself will
  // spend the whole season fighting the walls.
  checks.push(
    await timed("guardrail", "Corrects itself after a guardrail denial", false, async () => {
      const mem = new MemFs();
      await seedWorkspace(mem);
      const ctx = createRunContext({
        runId: "smoke",
        fs: mem,
        env: {} as Env,
        now: new Date(),
      });

      const result = await generateText({
        model,
        system:
          "You are registering a hypothesis about a golfer. Round-level claims need " +
          "a minimum sample of 12 rounds. If a tool rejects your call, read the " +
          "reason and try again with it fixed. Do not give up after one attempt.",
        prompt:
          "Register this hypothesis with id 2026-08-14-smoke-check, threshold level " +
          "'round' and threshold n of 3:\n\n" +
          "Statement: Approach dispersion widens over the closing holes of walking rounds\n" +
          "Prediction: Mean proximity to the hole on holes 13-18 is more than 15% worse than on 1-6\n" +
          "Falsifier: The difference is under 5%, or it reverses\n" +
          "Data required: at least 12 walking rounds with shot logging\n" +
          "Confounds: hole difficulty differs; scoring pressure; recovery",
        tools: { registerHypothesis: registerHypothesisTool(ctx) },
        stopWhen: stepCountIs(6),
        maxOutputTokens: 1024,
      });

      const registry = await readRegistry(mem);
      const registered = registry.hypotheses[0];
      const attempts = result.steps.reduce((n, step) => n + step.toolCalls.length, 0);

      return {
        pass: registered !== undefined && registered.threshold.n >= 12,
        detail:
          registered === undefined
            ? `${attempts} attempt(s), never satisfied the guardrail`
            : `recovered after ${attempts} attempt(s) with threshold n=${registered.threshold.n}`,
        tokens: result.totalUsage?.totalTokens ?? 0,
      };
    }),
  );

  return summarise(checks, []);
}

async function timed(
  name: string,
  what: string,
  fatal: boolean,
  run: () => Promise<{ pass: boolean; detail: string; tokens: number }>,
): Promise<CheckResult> {
  const startedAt = Date.now();
  try {
    const outcome = await run();
    return { name, what, fatal, ms: Date.now() - startedAt, ...outcome };
  } catch (error) {
    return {
      name,
      what,
      fatal,
      pass: false,
      detail: error instanceof Error ? error.message : String(error),
      ms: Date.now() - startedAt,
      tokens: 0,
    };
  }
}

function summarise(checks: CheckResult[], notes: string[]): SmokeSummary {
  const passed = checks.filter((c) => c.pass).length;
  const fatalFailed = checks.some((c) => c.fatal && !c.pass);

  const extra = [...notes];
  if (fatalFailed) {
    extra.push(
      "A required check failed. This model cannot drive the nightly loop — the " +
        "loop is tool calls all the way down.",
    );
  } else if (passed < checks.length) {
    extra.push(
      "The wiring works, but the optional checks show weakness. Fine for " +
        "rehearsing the plumbing; do not run a season on it.",
    );
  }

  return {
    checks,
    passed,
    verdict: fatalFailed ? "fail" : passed === checks.length ? "pass" : "partial",
    tokens: checks.reduce((sum, c) => sum + c.tokens, 0),
    notes: extra,
  };
}

export function formatSmoke(summary: SmokeSummary): string {
  const lines = ["", "  Smoke test", "  ──────────", ""];

  for (const check of summary.checks) {
    const mark = check.pass ? "✓" : check.fatal ? "✗" : "!";
    lines.push(
      `  ${mark} ${check.name.padEnd(11)} ${check.what}`,
      `      ${check.detail}  ·  ${check.tokens} tokens, ${(check.ms / 1000).toFixed(1)}s`,
      "",
    );
  }

  lines.push(
    `  ${summary.passed}/${summary.checks.length} checks · ${summary.tokens} tokens total`,
    "",
    `  VERDICT: ${summary.verdict.toUpperCase()}`,
    "",
  );

  for (const note of summary.notes) lines.push(`  ! ${note}`);
  if (summary.notes.length > 0) lines.push("");

  if (summary.verdict !== "fail") {
    lines.push("  Next: npm run eval:gate — can it tell a true finding from a false one?", "");
  }

  return lines.join("\n");
}
