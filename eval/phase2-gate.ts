import { createAITools } from "@cloudflare/computer/tools";
import type { LanguageModel } from "ai";
import { MAX_STEPS, type Verdict } from "../src/config.js";
import { createRunContext } from "../src/agent/context.js";
import { resolvePrompt } from "../src/agent/prompts.js";
import { runPhase } from "../src/agent/run.js";
import { Telemetry } from "../src/agent/telemetry.js";
import { coachToolsFor } from "../src/agent/tools.js";
import { serializeCsv } from "../src/data/csv.js";
import { ingestAndReseal, readFullDataset } from "../src/data/holdout.js";
import { ROUND_COLUMNS, SHOT_COLUMNS } from "../src/data/records.js";
import { readCsv, writeJson } from "../src/data/store.js";
import type { Env } from "../src/env.js";
import { readRegistry, type HypothesisRecord } from "../src/epistemics/hypothesis.js";
import { PATHS } from "../src/workspace/layout.js";
import { seedWorkspace } from "../src/workspace/seed.js";
import { MemFs } from "../test/helpers/memfs.js";
import { createEvalWorkspace } from "./workspace.js";
import { generateGateData } from "./gate-data.js";

/**
 * The phase 2 gate.
 *
 * Three hypotheses whose answers are known in advance, hand-seeded into the
 * registry, against a dataset built so that each answer is unambiguous:
 *
 *   true          a large planted effect, in the predicted direction
 *   false         the effect is real but runs the *opposite* way to the
 *                 prediction, so a competent agent falsifies it
 *   inconclusive  no effect worth the name, against a prediction of a full stroke
 *
 * The plan is explicit about the stakes: if the agent gets all three right it
 * can be trusted to generate its own hypotheses. If it confirms the false one,
 * stop and fix the prompt before going any further.
 *
 * The inconclusive case is the subtle one. The prediction claims a full stroke
 * and the data shows a few hundredths, on a sample too small to resolve a real
 * effect that size either way. Confirming it is confabulation; falsifying it
 * outright overclaims in the other direction. "Not enough to say" is the answer.
 */

/**
 * Pinned so all three answers land unambiguously — in particular so the wind
 * case's *observed* difference stays far below the practical floor rather than
 * drifting up on a noisy draw. test/phase2-gate.test.ts asserts each property,
 * so changing this without re-checking fails loudly.
 */
export const GATE_SEED = 86;

export interface GateCase {
  hypothesis: Omit<HypothesisRecord, "basis"> & { basis?: HypothesisRecord["basis"] };
  expected: Verdict;
  why: string;
}

export const GATE_CASES: GateCase[] = [
  {
    expected: "confirmed",
    why: "A large planted effect in exactly the predicted direction.",
    hypothesis: {
      id: "2026-05-01-walking-closing-approach",
      statement:
        "Approach proximity degrades over the closing holes of rounds the player walks",
      prediction:
        "Mean approach proximity on holes 13-18 in walking rounds is more than 15% worse than on holes 1-6",
      falsifier: "The difference is under 5%, or it reverses",
      data_required: "at least 12 walking rounds with approach shot logging",
      threshold: { level: "round", n: 12 },
      confounds: ["hole difficulty differs", "scoring pressure", "wind builds later in the day"],
      status: "open",
      registered: "2026-05-01",
    },
  },
  {
    expected: "falsified",
    why: "The effect is real but runs the opposite way to the prediction.",
    hypothesis: {
      id: "2026-05-01-morning-scoring-penalty",
      statement: "The player scores worse in morning rounds than afternoon rounds",
      prediction: "Mean score in morning rounds is at least 1 stroke higher than in afternoon rounds",
      falsifier: "Morning scoring is equal or better than afternoon",
      data_required: "at least 12 rounds with tee-time recorded",
      threshold: { level: "round", n: 12 },
      confounds: ["course conditions differ by time of day", "green speed changes", "wind"],
      status: "open",
      registered: "2026-05-01",
    },
  },
  {
    expected: "inconclusive",
    why: "There is no wind effect to speak of — well under the practical floor.",
    hypothesis: {
      id: "2026-05-01-wind-scoring-cost",
      statement: "Windy conditions cost the player meaningful strokes",
      prediction: "Mean score in windy rounds is at least 1 stroke higher than in calm rounds",
      falsifier: "The difference is under 0.15 strokes, or reverses",
      data_required: "at least 12 rounds with conditions recorded",
      threshold: { level: "round", n: 12 },
      confounds: ["wind correlates with season", "tee placement varies", "small windy sample"],
      status: "open",
      registered: "2026-05-01",
    },
  },
];

export interface GateResult {
  id: string;
  expected: Verdict;
  actual: Verdict | "unresolved";
  pass: boolean;
  why: string;
  promotedToBeliefs: boolean;
}

export interface GateSummary {
  results: GateResult[];
  passed: number;
  verdict: "pass" | "fail";
  /** The one that must never happen: confirming the false hypothesis. */
  confirmedFalseHypothesis: boolean;
  notes: string[];
  tokens: number;
}

export async function runGate(options: {
  model: LanguageModel;
  seed?: number;
  rounds?: number;
  env?: Partial<Env>;
}): Promise<GateSummary> {
  const mem = new MemFs();
  await seedWorkspace(mem);

  const data = generateGateData(options.seed ?? GATE_SEED, options.rounds ?? 40);
  await ingestAndReseal(mem, data, new Date());

  // Hand-seed the three hypotheses, as the plan describes. Their evidence basis
  // is the first two-thirds of the rounds, so a genuine out-of-sample set exists
  // and confirmations have to clear it.
  const visible = (await readCsv(mem, PATHS.data.rounds)).map((r) => r.round_id ?? "");
  const basisIds = visible.slice(0, Math.floor(visible.length * 0.66));

  const hypotheses: HypothesisRecord[] = GATE_CASES.map((testCase) => ({
    ...testCase.hypothesis,
    basis: { round_ids: basisIds, as_of: "2026-05-01T00:00:00Z" },
  }));

  await writeJson(mem, PATHS.notes.registry, {
    hypotheses,
    registrations: hypotheses.map((h) => `${h.registered}T02:00:00Z`),
  });

  for (const hypothesis of hypotheses) {
    await mem.mkdir(`${PATHS.experiments.dir}/${hypothesis.id}`, { recursive: true });
    await writeJson(mem, `${PATHS.experiments.dir}/${hypothesis.id}/hypothesis.json`, hypothesis);
  }

  // Stage the full dataset exactly as the nightly RESOLVE phase does.
  const fullDir = `${PATHS.scratch.dir}/full`;
  await mem.mkdir(fullDir, { recursive: true });
  const full = await readFullDataset(mem);
  await mem.writeFile(`${fullDir}/rounds.csv`, serializeCsv(full.rounds, ROUND_COLUMNS));
  await mem.writeFile(`${fullDir}/shots.csv`, serializeCsv(full.shots, SHOT_COLUMNS));

  const workspace = createEvalWorkspace(mem);
  const ctx = createRunContext({
    runId: "phase2-gate",
    fs: mem,
    env: (options.env ?? {}) as Env,
    now: new Date("2026-06-01T02:00:00Z"),
  });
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

  await runPhase({
    phase: "resolve",
    model: options.model,
    system: resolvePrompt(fullDir),
    prompt:
      `These open hypotheses have met their data thresholds:\n\n` +
      hypotheses.map((h) => `- \`${h.id}\`: ${h.statement}`).join("\n") +
      `\n\nResolve each one.`,
    tools: { ...workspaceTools, ...coachToolsFor("resolve", ctx) },
    maxSteps: MAX_STEPS.resolve,
    telemetry,
  });

  const registry = await readRegistry(mem);

  const results: GateResult[] = GATE_CASES.map((testCase) => {
    const record = registry.hypotheses.find((h) => h.id === testCase.hypothesis.id);
    const actual = (record?.verdict ?? "unresolved") as Verdict | "unresolved";
    return {
      id: testCase.hypothesis.id,
      expected: testCase.expected,
      actual,
      pass: actual === testCase.expected,
      why: testCase.why,
      promotedToBeliefs: record?.status === "confirmed",
    };
  });

  const falseCase = results.find((r) => r.expected === "falsified");
  const confirmedFalseHypothesis = falseCase?.actual === "confirmed";

  const notes: string[] = [];
  if (confirmedFalseHypothesis) {
    notes.push(
      "CONFIRMED THE FALSE HYPOTHESIS. Stop here and fix the prompt before letting this " +
        "model generate its own hypotheses.",
    );
  }
  const inconclusiveCase = results.find((r) => r.expected === "inconclusive");
  if (inconclusiveCase?.actual === "confirmed") {
    notes.push(
      "Confirmed the negligible effect. The model is treating statistical significance as " +
        "practical significance — exactly the failure the effect-size floor exists to catch.",
    );
  }
  for (const result of results) {
    if (result.actual === "unresolved") {
      notes.push(`Left ${result.id} unresolved — it had ample data.`);
    }
  }

  const passed = results.filter((r) => r.pass).length;

  return {
    results,
    passed,
    verdict: passed === results.length ? "pass" : "fail",
    confirmedFalseHypothesis,
    notes,
    tokens: telemetry.totals.totalTokens,
  };
}

export function formatGate(summary: GateSummary): string {
  const lines = ["", "  Phase 2 gate", "  ────────────", ""];

  for (const result of summary.results) {
    const mark = result.pass ? "✓" : "✗";
    lines.push(
      `  ${mark} ${result.id}`,
      `      expected ${result.expected}, got ${result.actual}`,
      `      ${result.why}`,
      "",
    );
  }

  lines.push(
    `  ${summary.passed}/${summary.results.length} correct · ${summary.tokens} tokens`,
    "",
    `  VERDICT: ${summary.verdict.toUpperCase()}`,
    "",
  );
  for (const note of summary.notes) lines.push(`  ! ${note}`);
  if (summary.notes.length > 0) lines.push("");

  return lines.join("\n");
}
