import { createAITools } from "@cloudflare/computer/tools";
import type { Workspace } from "@cloudflare/computer";
import { MAX_STEPS, FALSIFICATION_SWEEP_DAYS, WEEKLY_REVIEW_DAY } from "./config.js";
import { createRunContext, type RunContext } from "./agent/context.js";
import { createModel } from "./agent/model.js";
import {
  generatePrompt,
  orientPrompt,
  prescribePrompt,
  reportPrompt,
  resolvePrompt,
  weeklyPrompt,
} from "./agent/prompts.js";
import { runPhase } from "./agent/run.js";
import { Telemetry } from "./agent/telemetry.js";
import { coachToolsFor } from "./agent/tools.js";
import { serializeCsv } from "./data/csv.js";
import { readFullDataset, ingestAndReseal } from "./data/holdout.js";
import {
  PRACTICE_COLUMNS,
  RECOVERY_COLUMNS,
  ROUND_COLUMNS,
  SHOT_COLUMNS,
} from "./data/records.js";
import { fetchAll } from "./data/sources.js";
import { appendMarkdown, exists, readCsv, readOr, type Fs } from "./data/store.js";
import { advance, maxTimestamp, readWatermarks, writeWatermarks } from "./data/watermarks.js";
import type { Env } from "./env.js";
import { checkResolvable } from "./epistemics/guardrails.js";
import { openHypotheses, readRegistry } from "./epistemics/hypothesis.js";
import { PATHS, isoDate, weeklyReportPath } from "./workspace/layout.js";
import { mergeById } from "./data/csv.js";

/**
 * The nightly loop.
 *
 * Six phases, and the run is expected to end at the second one. The phases are
 * gated by code rather than by the model's own account of what it intends to
 * do: RESOLVE runs when the data thresholds are actually met, GENERATE runs only
 * if the agent explicitly justified it, and the whole thing stops otherwise.
 */

export interface NightlyResult {
  runId: string;
  stoppedAt: "ingest" | "orient" | "complete";
  reason?: string;
  ingested: { rounds: number; shots: number; practice: number; recovery: number };
  resolved: Array<{ id: string; verdict: string; promoted: boolean }>;
  registered: string[];
  tokens: string;
}

export async function runNightly(options: {
  workspace: Workspace;
  fs: Fs;
  env: Env;
  now: Date;
  /** Injected for tests; defaults to the configured provider. */
  model?: ReturnType<typeof createModel>;
}): Promise<NightlyResult> {
  const { workspace, fs, env, now } = options;
  const runId = `${isoDate(now)}-${now.getTime().toString(36)}`;
  const ctx = createRunContext({ runId, fs, env, now });
  const telemetry = new Telemetry();

  await resetScratch(fs);

  // ---- Phase 1: INGEST ------------------------------------------------------
  const ingested = await ingest(ctx);
  if (!ingested.ok) {
    await logRun(fs, now, `ingest failed (${ingested.reason}) — skipped the night`);
    return {
      runId,
      stoppedAt: "ingest",
      reason: ingested.reason,
      ingested: { rounds: 0, shots: 0, practice: 0, recovery: 0 },
      resolved: [],
      registered: [],
      tokens: telemetry.summary(),
    };
  }

  const model = options.model ?? createModel(env);
  const workspaceTools = createAITools({
    workspace,
    shell: {
      defaultBackend: "shell",
      backends: {
        shell: {
          description:
            "Fast in-Worker shell for reading and searching files. No network, no npm. Use this first.",
        },
        isolate: {
          description:
            "JavaScript module runner. Use for analysis — import /scripts/stats.js and /scripts/csv.js. This is where analysis belongs.",
        },
        ...(env.COACH_CONTAINER
          ? {
              container: {
                description:
                  "Full Linux with Python and CLI tools. Slow to start. Only for work the isolate genuinely cannot do: scipy, GDAL, PDF generation.",
              },
            }
          : {}),
      },
    },
  });

  // ---- Phase 2: ORIENT ------------------------------------------------------
  const orient = await runPhase({
    phase: "orient",
    model: model.model,
    system: orientPrompt(),
    prompt: buildOrientBrief(ingested.summary),
    tools: { ...workspaceTools, ...coachToolsFor("orient", ctx) },
    maxSteps: MAX_STEPS.orient,
    telemetry,
  });

  const resolvable = await findResolvable(fs);

  // The weekly review runs on its own cadence, including through quiet weeks —
  // it is the synthesis the player actually reads, and a week of nothing is
  // itself worth one honest paragraph.
  await maybeWeeklyReview({ workspace, fs, now, model, telemetry, workspaceTools });

  // Nothing to resolve and no justified proposal: the night is over. This is the
  // expected outcome and it costs one cheap phase.
  if (resolvable.length === 0 && !ctx.proposal) {
    const reason = ctx.stop?.reason ?? summarise(orient.text) ?? "nothing to do";
    await logRun(fs, now, reason);
    return {
      runId,
      stoppedAt: "orient",
      reason,
      ingested: ingested.summary,
      resolved: [],
      registered: [],
      tokens: telemetry.summary(),
    };
  }

  // ---- Phase 3: RESOLVE -----------------------------------------------------
  if (resolvable.length > 0) {
    const fullPath = await materialiseFullDataset(fs);
    await runPhase({
      phase: "resolve",
      model: model.model,
      system: resolvePrompt(fullPath),
      prompt:
        `These open hypotheses have met their data thresholds:\n\n` +
        resolvable.map((h) => `- \`${h.id}\`: ${h.statement}`).join("\n") +
        `\n\nResolve each one.`,
      tools: { ...workspaceTools, ...coachToolsFor("resolve", ctx) },
      maxSteps: MAX_STEPS.resolve,
      telemetry,
    });
    // The full dataset does not outlive the phase that is allowed to see it.
    await fs.rm(`${PATHS.scratch.dir}/full`, { recursive: true, force: true });
  }

  // ---- Phase 4: GENERATE ----------------------------------------------------
  if (ctx.proposal) {
    const sweep = await isFalsificationSweepDue(fs, now);
    await runPhase({
      phase: "generate",
      model: model.model,
      system: generatePrompt(),
      prompt: sweep
        ? `Tonight is a falsification sweep. Rather than opening a new line of ` +
          `enquiry, pick one belief from ${PATHS.notes.beliefs} — preferably one ` +
          `you rely on most — and actively try to break it. Register the attempt ` +
          `as a hypothesis whose prediction is that the belief FAILS to replicate ` +
          `on recent data. If it survives a real attempt, that is worth knowing; ` +
          `if it does not, amend it.\n\nThe agent's stated reason for continuing ` +
          `tonight was:\n\n${ctx.proposal.reason}`
        : `Your orientation note argued for opening an investigation:\n\n` +
          `${ctx.proposal.reason}\n\nProceed, or decide on reflection that it does ` +
          `not clear the bar and register nothing.`,
      tools: { ...workspaceTools, ...coachToolsFor("generate", ctx) },
      maxSteps: MAX_STEPS.generate,
      telemetry,
    });
  }

  const didWork = ctx.resolved.length > 0 || ctx.registered.length > 0;

  if (!didWork) {
    const reason = "investigated, nothing cleared the bar";
    await logRun(fs, now, reason);
    return {
      runId,
      stoppedAt: "orient",
      reason,
      ingested: ingested.summary,
      resolved: [],
      registered: [],
      tokens: telemetry.summary(),
    };
  }

  // ---- Phase 5: PRESCRIBE ---------------------------------------------------
  await runPhase({
    phase: "prescribe",
    model: model.model,
    system: prescribePrompt(await recoveryNote(fs)),
    prompt: "Write tomorrow's practice plan.",
    tools: workspaceTools,
    maxSteps: MAX_STEPS.prescribe,
    telemetry,
  });

  // ---- Phase 6: REPORT ------------------------------------------------------
  await runPhase({
    phase: "report",
    model: model.model,
    system: reportPrompt(buildFacts(ctx, ingested.summary)),
    prompt: `Write and send tonight's digest.`,
    tools: { ...workspaceTools, ...coachToolsFor("report", ctx) },
    maxSteps: MAX_STEPS.report,
    telemetry,
  });

  await logRun(
    fs,
    now,
    [
      ingested.summary.rounds > 0 ? `+${ingested.summary.rounds} rounds` : null,
      ctx.resolved.length > 0 ? ctx.resolved.map((r) => `${r.id}→${r.verdict}`).join(", ") : null,
      ctx.registered.length > 0 ? `opened ${ctx.registered.join(", ")}` : null,
      telemetry.summary(),
    ]
      .filter(Boolean)
      .join(" | "),
  );

  return {
    runId,
    stoppedAt: "complete",
    ingested: ingested.summary,
    resolved: ctx.resolved,
    registered: ctx.registered,
    tokens: telemetry.summary(),
  };
}

// ---------------------------------------------------------------------------
// Phase 1 is deterministic code, not an agent. There is no judgement in it, and
// an agent that can half-write /data/ is a liability.
// ---------------------------------------------------------------------------

type IngestResult =
  | { ok: true; summary: NightlyResult["ingested"] }
  | { ok: false; reason: string };

async function ingest(ctx: RunContext): Promise<IngestResult> {
  const { fs, env, now } = ctx;
  const watermarks = await readWatermarks(fs);

  const outcome = await fetchAll(env, {
    rounds: watermarks.sources.rounds,
    recovery: watermarks.sources.recovery,
  });

  if (!outcome.ok) {
    // Nothing has been written at this point, so the night skips cleanly.
    return { ok: false, reason: `${outcome.source}: ${outcome.reason}` };
  }

  const { batch } = outcome;

  // Rounds and shots go through the seal; practice and recovery are not
  // round-scoped and merge directly.
  const sealResult = await ingestAndReseal(
    fs,
    { rounds: batch.rounds, shots: batch.shots },
    now,
  );

  const practiceBefore = await readCsv(fs, PATHS.data.practice);
  const practiceMerge = mergeById(practiceBefore, batch.practice, "session_id");
  await fs.writeFile(PATHS.data.practice, serializeCsv(practiceMerge.rows, PRACTICE_COLUMNS));

  const recoveryBefore = await readCsv(fs, PATHS.data.recovery);
  const recoveryMerge = mergeById(recoveryBefore, batch.recovery, "date");
  await fs.writeFile(PATHS.data.recovery, serializeCsv(recoveryMerge.rows, RECOVERY_COLUMNS));

  let next = advance(watermarks, "rounds", maxTimestamp(batch.rounds));
  next = advance(next, "recovery", maxTimestamp(batch.recovery));
  await writeWatermarks(fs, next, now);

  if (batch.rejected.length > 0) {
    ctx.log.push(`${batch.rejected.length} records rejected in validation`);
  }

  return {
    ok: true,
    summary: {
      rounds: sealResult.addedRounds,
      shots: sealResult.addedShots,
      practice: practiceMerge.added,
      recovery: recoveryMerge.added,
    },
  };
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

async function resetScratch(fs: Fs): Promise<void> {
  await fs.rm(PATHS.scratch.dir, { recursive: true, force: true });
  await fs.mkdir(PATHS.scratch.dir, { recursive: true });
}

/**
 * Which open hypotheses could now be resolved?
 *
 * This is an upper bound: it counts all available units at the hypothesis's
 * claim level, not the specific subset the hypothesis actually needs (e.g.
 * "walking rounds only"). That is deliberate — it decides whether the RESOLVE
 * phase is worth running at all, while the real floor is enforced against the
 * agent's reported n inside resolveHypothesis.
 */
async function findResolvable(fs: Fs) {
  const registry = await readRegistry(fs);
  const open = openHypotheses(registry);
  if (open.length === 0) return [];

  const [rounds, shots, practice] = await Promise.all([
    readFullDataset(fs).then((data) => data.rounds.length),
    readFullDataset(fs).then((data) => data.shots.length),
    readCsv(fs, PATHS.data.practice).then((rows) => rows.length),
  ]);

  const available = { round: rounds, shot: shots, session: practice };

  return open.filter((h) => checkResolvable(h, available[h.threshold.level]).ok);
}

/** Stage the union of open and sealed data where only RESOLVE can reach it. */
async function materialiseFullDataset(fs: Fs): Promise<string> {
  const dir = `${PATHS.scratch.dir}/full`;
  await fs.mkdir(dir, { recursive: true });
  const { rounds, shots } = await readFullDataset(fs);
  await fs.writeFile(`${dir}/rounds.csv`, serializeCsv(rounds, ROUND_COLUMNS));
  await fs.writeFile(`${dir}/shots.csv`, serializeCsv(shots, SHOT_COLUMNS));
  return dir;
}

/**
 * Write the weekly review once per ISO week, on the configured day.
 *
 * Deliberately keyed on "is there already a file for this week" rather than a
 * stored cursor: if the coach is down on the chosen day, the review still gets
 * written on the next run rather than being silently skipped for a week.
 */
async function maybeWeeklyReview(options: {
  workspace: Workspace;
  fs: Fs;
  now: Date;
  model: ReturnType<typeof createModel>;
  telemetry: Telemetry;
  workspaceTools: ReturnType<typeof createAITools>;
}): Promise<void> {
  const { fs, now, model, telemetry, workspaceTools } = options;

  const path = weeklyReportPath(now);
  if (await exists(fs, path)) return;

  // Only from the configured day onward, so a week's review covers a whole week.
  if (now.getUTCDay() < WEEKLY_REVIEW_DAY) return;

  const previousDate = new Date(now.getTime() - 7 * 86_400_000);
  const previous = await readOr(fs, weeklyReportPath(previousDate), "");

  await runPhase({
    phase: "weekly",
    model: model.model,
    system: weeklyPrompt(previous),
    prompt: `Write this week's review to ${path}.`,
    tools: workspaceTools,
    maxSteps: MAX_STEPS.weekly,
    telemetry,
  });
}

async function isFalsificationSweepDue(fs: Fs, now: Date): Promise<boolean> {
  const registry = await readRegistry(fs);
  const confirmed = registry.hypotheses.filter((h) => h.status === "confirmed");
  if (confirmed.length === 0) return false;

  const lastSweep = registry.hypotheses
    .filter((h) => h.id.includes("falsify") || h.statement.toLowerCase().includes("fails to replicate"))
    .map((h) => Date.parse(h.registered))
    .filter((t) => Number.isFinite(t))
    .sort((a, b) => b - a)[0];

  if (lastSweep === undefined) return true;
  return now.getTime() - lastSweep >= FALSIFICATION_SWEEP_DAYS * 86_400_000;
}

async function recoveryNote(fs: Fs): Promise<string> {
  const rows = await readCsv(fs, PATHS.data.recovery);
  if (rows.length === 0) return "no recovery data available — assume a normal day";
  const latest = rows.reduce((a, b) => ((a.date ?? "") > (b.date ?? "") ? a : b));
  const parts = [
    latest.recovery_score ? `recovery ${latest.recovery_score}` : null,
    latest.sleep_hours ? `${latest.sleep_hours}h sleep` : null,
    latest.hrv_ms ? `HRV ${latest.hrv_ms}ms` : null,
    latest.strain ? `strain ${latest.strain}` : null,
  ].filter(Boolean);
  return parts.length > 0 ? `${parts.join(", ")} (as of ${latest.date})` : "no usable recovery data";
}

function buildOrientBrief(summary: NightlyResult["ingested"]): string {
  const parts = [
    `${summary.rounds} new rounds`,
    `${summary.shots} new shots`,
    `${summary.practice} new practice sessions`,
    `${summary.recovery} new recovery days`,
  ];
  return (
    `Tonight's ingest: ${parts.join(", ")}.\n\n` +
    `Orient yourself, then either call stopRun or justify continuing with ` +
    `proposeInvestigation.`
  );
}

function buildFacts(ctx: RunContext, summary: NightlyResult["ingested"]): string {
  const lines = [
    `Ingested: ${summary.rounds} rounds, ${summary.shots} shots, ${summary.practice} practice sessions, ${summary.recovery} recovery days.`,
  ];

  if (ctx.resolved.length === 0) {
    lines.push("Resolved: nothing.");
  } else {
    for (const item of ctx.resolved) {
      lines.push(
        `Resolved: ${item.id} → ${item.verdict}${item.promoted ? " (promoted to beliefs.md)" : ""}.`,
      );
    }
  }

  lines.push(
    ctx.registered.length === 0
      ? "Newly open: nothing."
      : `Newly open: ${ctx.registered.join(", ")}.`,
  );

  if (ctx.log.length > 0) lines.push(`Notes: ${ctx.log.join("; ")}.`);
  return lines.join("\n");
}

function summarise(text: string): string | undefined {
  const trimmed = text.trim().split("\n")[0]?.trim();
  if (!trimmed) return undefined;
  return trimmed.length > 160 ? `${trimmed.slice(0, 157)}...` : trimmed;
}

/** One line per run. The record of nights that correctly did nothing. */
async function logRun(fs: Fs, now: Date, entry: string): Promise<void> {
  await appendMarkdown(fs, PATHS.reports.log, "Run log", `- ${now.toISOString()} — ${entry}`);
}
