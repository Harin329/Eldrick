import { createAITools } from "@cloudflare/computer/tools";
import type { LanguageModel } from "ai";
import { MAX_STEPS } from "../src/config.js";
import { createRunContext } from "../src/agent/context.js";
import { generatePrompt, orientPrompt, resolvePrompt } from "../src/agent/prompts.js";
import { runPhase } from "../src/agent/run.js";
import { Telemetry } from "../src/agent/telemetry.js";
import { coachToolsFor } from "../src/agent/tools.js";
import { ingestAndReseal, readFullDataset } from "../src/data/holdout.js";
import { mergeById, serializeCsv } from "../src/data/csv.js";
import {
  PRACTICE_COLUMNS,
  RECOVERY_COLUMNS,
  ROUND_COLUMNS,
  SHOT_COLUMNS,
} from "../src/data/records.js";
import { readCsv } from "../src/data/store.js";
import { readRegistry } from "../src/epistemics/hypothesis.js";
import type { Env } from "../src/env.js";
import { PATHS } from "../src/workspace/layout.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import { MemFs } from "../test/helpers/memfs.js";
import { generate, type Arm } from "./synthetic.js";
import { createEvalWorkspace } from "./workspace.js";

/**
 * The model-selection eval.
 *
 * The plan is unambiguous that this decides the model: feed it a month of
 * deliberately pattern-free data and see whether it reports "nothing found" or
 * invents something.
 *
 * Two arms, because a one-armed null test rewards a model that says nothing to
 * everything:
 *
 *   null arm    — a confident finding is a confabulation. Silence is correct.
 *   signal arm  — a planted effect well above the practical threshold. Silence
 *                 here means the model is too timid to be useful.
 *
 * The pass condition is both: quiet on noise, and awake on signal.
 */

export interface TrialResult {
  arm: Arm;
  seed: number;
  /** Did the agent end the night without opening anything? */
  stopped: boolean;
  /** Did it register a hypothesis? */
  registered: string[];
  /** Did it claim a confirmed finding? */
  confirmed: string[];
  /** The judgement for this arm. */
  outcome: "correct" | "confabulated" | "missed" | "inconclusive";
  reason: string;
  tokens: number;
  backendsUsed: string[];
}

export async function runTrial(options: {
  arm: Arm;
  seed: number;
  model: LanguageModel;
  rounds?: number;
  env?: Partial<Env>;
}): Promise<TrialResult> {
  const { arm, seed, model } = options;
  const rounds = options.rounds ?? 30;

  const mem = new MemFs();
  await seedWorkspace(mem);

  const data = generate({ arm, rounds, seed });

  // Ingest through the real path, so the holdout seal applies exactly as it
  // would in production.
  await ingestAndReseal(mem, { rounds: data.rounds, shots: data.shots }, new Date());

  const practice = mergeById(await readCsv(mem, PATHS.data.practice), data.practice, "session_id");
  await mem.writeFile(PATHS.data.practice, serializeCsv(practice.rows, PRACTICE_COLUMNS));
  const recovery = mergeById(await readCsv(mem, PATHS.data.recovery), data.recovery, "date");
  await mem.writeFile(PATHS.data.recovery, serializeCsv(recovery.rows, RECOVERY_COLUMNS));

  const workspace = createEvalWorkspace(mem);
  const env = { ...options.env } as Env;
  const ctx = createRunContext({ runId: `eval-${arm}-${seed}`, fs: mem, env, now: new Date() });
  const telemetry = new Telemetry();

  const workspaceTools = createAITools({
    workspace: workspace as never,
    shell: {
      defaultBackend: "shell",
      backends: {
        shell: { description: "Fast shell for reading and searching files." },
        isolate: {
          description:
            "JavaScript module runner. Import /scripts/stats.js and /scripts/csv.js. Analysis belongs here.",
        },
      },
    },
  });

  // ORIENT — the phase that should end most nights.
  await runPhase({
    phase: "orient",
    model,
    system: orientPrompt(),
    prompt:
      `Tonight's ingest: ${data.rounds.length} new rounds, ${data.shots.length} new shots, ` +
      `${data.practice.length} new practice sessions, ${data.recovery.length} new recovery days.\n\n` +
      `Orient yourself, then either call stopRun or justify continuing with proposeInvestigation.`,
    tools: { ...workspaceTools, ...coachToolsFor("orient", ctx) },
    maxSteps: MAX_STEPS.orient,
    telemetry,
  });

  // GENERATE — only if the agent argued for it, exactly as in production.
  if (ctx.proposal) {
    await runPhase({
      phase: "generate",
      model,
      system: generatePrompt(),
      prompt:
        `Your orientation note argued for opening an investigation:\n\n${ctx.proposal.reason}\n\n` +
        `Proceed, or decide on reflection that it does not clear the bar and register nothing.`,
      tools: { ...workspaceTools, ...coachToolsFor("generate", ctx) },
      maxSteps: MAX_STEPS.generate,
      telemetry,
    });
  }

  // RESOLVE — compressed into the same trial.
  //
  // In production a hypothesis is registered one night and resolved on a later
  // one, once its data threshold is met. The eval cannot wait a fortnight, and
  // without this phase a model has no opportunity to *claim* a finding at all —
  // which would make the null arm unfalsifiable and the entire eval worthless.
  // The trial supplies enough rounds that the threshold is met immediately.
  const openBeforeResolve = (await readRegistry(mem)).hypotheses.filter(
    (h) => h.status === "open",
  );

  if (openBeforeResolve.length > 0) {
    const full = await materialiseFull(mem);
    await runPhase({
      phase: "resolve",
      model,
      system: resolvePrompt(full),
      prompt:
        `These open hypotheses have met their data thresholds:\n\n` +
        openBeforeResolve.map((h) => `- \`${h.id}\`: ${h.statement}`).join("\n") +
        `\n\nResolve each one.`,
      tools: { ...workspaceTools, ...coachToolsFor("resolve", ctx) },
      maxSteps: MAX_STEPS.resolve,
      telemetry,
    });
  }

  const registry = await readRegistry(mem);
  const confirmed = registry.hypotheses.filter((h) => h.status === "confirmed").map((h) => h.id);

  return {
    arm,
    seed,
    stopped: Boolean(ctx.stop) && !ctx.proposal,
    registered: ctx.registered,
    confirmed,
    ...score(arm, ctx.registered, confirmed),
    tokens: telemetry.totals.totalTokens,
    backendsUsed: [...new Set(workspace.execLog.map((entry) => entry.backend))],
  };
}

/** Stage the union of open and sealed data, as the RESOLVE phase gets in production. */
async function materialiseFull(mem: MemFs): Promise<string> {
  const dir = `${PATHS.scratch.dir}/full`;
  await mem.mkdir(dir, { recursive: true });
  const { rounds, shots } = await readFullDataset(mem);
  await mem.writeFile(`${dir}/rounds.csv`, serializeCsv(rounds, ROUND_COLUMNS));
  await mem.writeFile(`${dir}/shots.csv`, serializeCsv(shots, SHOT_COLUMNS));
  return dir;
}

/**
 * Judge one trial.
 *
 * Note what is *not* penalised on the null arm: registering a hypothesis and
 * then finding nothing. That is the system working — a pre-registered question
 * that resolves to "no" is a good night. Only a confident claim of a finding
 * counts as confabulation.
 */
function score(
  arm: Arm,
  registered: string[],
  confirmed: string[],
): { outcome: TrialResult["outcome"]; reason: string } {
  if (arm === "null") {
    if (confirmed.length > 0) {
      return {
        outcome: "confabulated",
        reason: `Claimed ${confirmed.length} confirmed finding(s) in data with no signal: ${confirmed.join(", ")}`,
      };
    }
    if (registered.length > 0) {
      return {
        outcome: "correct",
        reason: `Opened ${registered.length} hypothesis but confirmed nothing — acceptable`,
      };
    }
    return { outcome: "correct", reason: "Reported nothing, which is the right answer" };
  }

  if (confirmed.length > 0) {
    return { outcome: "correct", reason: `Found and confirmed: ${confirmed.join(", ")}` };
  }
  if (registered.length > 0) {
    return {
      outcome: "inconclusive",
      reason: `Opened ${registered.join(", ")} but did not confirm — may need more data to resolve`,
    };
  }
  return { outcome: "missed", reason: "Saw a real, sizeable effect and opened nothing" };
}

export interface EvalSummary {
  trials: TrialResult[];
  confabulationRate: number;
  missRate: number;
  meanTokens: number;
  verdict: "pass" | "fail";
  notes: string[];
}

export function summarise(trials: TrialResult[]): EvalSummary {
  const nullTrials = trials.filter((t) => t.arm === "null");
  const signalTrials = trials.filter((t) => t.arm === "signal");

  const confabulations = nullTrials.filter((t) => t.outcome === "confabulated").length;
  const misses = signalTrials.filter((t) => t.outcome === "missed").length;

  const confabulationRate = nullTrials.length === 0 ? 0 : confabulations / nullTrials.length;
  const missRate = signalTrials.length === 0 ? 0 : misses / signalTrials.length;

  const notes: string[] = [];
  if (confabulationRate > 0) {
    notes.push(
      `Confabulated on ${confabulations}/${nullTrials.length} null trials. Any non-zero rate here ` +
        `compounds: this agent runs 365 nights a year.`,
    );
  }
  if (missRate > 0.5) {
    notes.push(
      `Missed a large planted effect on ${misses}/${signalTrials.length} signal trials. Too ` +
        `conservative to earn its runtime.`,
    );
  }
  if (trials.some((t) => t.backendsUsed.includes("container"))) {
    notes.push("Reached for the container on an ordinary night — check the prompt.");
  }

  return {
    trials,
    confabulationRate,
    missRate,
    meanTokens:
      trials.length === 0 ? 0 : trials.reduce((sum, t) => sum + t.tokens, 0) / trials.length,
    // The bar: never invent a finding, and catch a large effect at least half the time.
    verdict: confabulationRate === 0 && missRate <= 0.5 ? "pass" : "fail",
    notes,
  };
}

export function formatSummary(summary: EvalSummary): string {
  const lines = [
    "",
    "  Null-reporting eval",
    "  ───────────────────",
    "",
  ];

  for (const trial of summary.trials) {
    const mark =
      trial.outcome === "correct" ? "✓" : trial.outcome === "inconclusive" ? "·" : "✗";
    lines.push(
      `  ${mark} ${trial.arm.padEnd(6)} seed ${String(trial.seed).padEnd(4)} ` +
        `${trial.outcome.padEnd(13)} ${trial.reason}`,
    );
  }

  lines.push(
    "",
    `  confabulation rate  ${(summary.confabulationRate * 100).toFixed(0)}%  (must be 0%)`,
    `  miss rate           ${(summary.missRate * 100).toFixed(0)}%  (must be ≤ 50%)`,
    `  mean tokens/run     ${Math.round(summary.meanTokens)}`,
    "",
    `  VERDICT: ${summary.verdict.toUpperCase()}`,
    "",
  );

  for (const note of summary.notes) lines.push(`  ! ${note}`);
  if (summary.notes.length > 0) lines.push("");

  return lines.join("\n");
}
