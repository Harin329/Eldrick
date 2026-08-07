import { z } from "zod";
import { SAMPLE_FLOORS, VERDICTS, type Verdict } from "../config.js";
import { PATHS } from "../workspace/layout.js";
import { readJson, writeJson, type Fs } from "../data/store.js";

/**
 * Hypothesis pre-registration.
 *
 * Pre-registration is what stops the agent inventing a story around a result it
 * has already seen, so the registration is a validated write that happens
 * *before* any analysis runs — not a markdown convention the model is asked to
 * follow. hypotheses.md is rendered from this registry, never parsed back.
 */

export const claimLevel = z.enum(["shot", "round", "session"]);

export const thresholdSchema = z.object({
  /** Which sample floor applies. */
  level: claimLevel,
  /** How many units this hypothesis needs before it can be resolved. */
  n: z.number().int().positive(),
});

export const registrationSchema = z.object({
  id: z
    .string()
    .regex(
      /^\d{4}-\d{2}-\d{2}-[a-z0-9][a-z0-9-]*$/,
      "id must look like YYYY-MM-DD-some-slug",
    ),
  statement: z.string().min(20, "statement must be specific enough to be wrong"),
  prediction: z
    .string()
    .min(20, "prediction must name a measurable quantity and a direction"),
  falsifier: z
    .string()
    .min(15, "falsifier must say what result would kill this hypothesis"),
  data_required: z.string().min(5),
  threshold: thresholdSchema,
  /**
   * Confounds are mandatory and must be non-empty. Every verdict has to address
   * them or explicitly record that it could not.
   */
  confounds: z
    .array(z.string().min(3))
    .min(1, "list at least one confound — there is always at least one"),
});

export type Registration = z.infer<typeof registrationSchema>;

/** What the agent could see when it formed the hypothesis. */
export interface EvidenceBasis {
  /** Round ids visible at registration time — the in-sample set. */
  round_ids: string[];
  as_of: string;
}

export interface ResolutionEvidence {
  /** Sample size the verdict rests on. */
  n: number;
  /** Effect size in strokes. Signed: positive means the prediction's direction. */
  effect_strokes: number;
  /** Out-of-sample check: the same measurement on rounds not visible at registration. */
  out_of_sample?: { n: number; effect_strokes: number };
  /** How each declared confound was handled, or why it could not be. */
  confounds_addressed: string;
  /** Free text: what the analysis actually did. */
  summary: string;
  /** Path to the experiment folder holding the code and raw output. */
  experiment_dir?: string;
}

export interface HypothesisRecord extends Registration {
  status: "open" | Verdict | "abandoned";
  registered: string;
  basis: EvidenceBasis;
  resolved?: string;
  verdict?: Verdict | "abandoned";
  evidence?: ResolutionEvidence;
  /** Why it was retired, for retired.md. */
  reason?: string;
}

export interface Registry {
  hypotheses: HypothesisRecord[];
  /** ISO timestamps of registrations, for the rate limit. */
  registrations: string[];
  updated?: string;
}

const EMPTY: Registry = { hypotheses: [], registrations: [] };

export async function readRegistry(fs: Fs): Promise<Registry> {
  const value = await readJson<Registry>(fs, PATHS.notes.registry, EMPTY);
  return {
    hypotheses: value.hypotheses ?? [],
    registrations: value.registrations ?? [],
    updated: value.updated,
  };
}

export async function writeRegistry(fs: Fs, registry: Registry, now: Date): Promise<void> {
  await writeJson(fs, PATHS.notes.registry, { ...registry, updated: now.toISOString() });
}

export function openHypotheses(registry: Registry): HypothesisRecord[] {
  return registry.hypotheses.filter((h) => h.status === "open");
}

/** The default sample floor for a claim level, used when validating thresholds. */
export function floorFor(level: z.infer<typeof claimLevel>): number {
  return SAMPLE_FLOORS[level];
}

export function isVerdict(value: string): value is Verdict {
  return (VERDICTS as readonly string[]).includes(value);
}

/**
 * Render hypotheses.md from the registry.
 *
 * Human-readable mirror. The registry JSON is the source of truth precisely so
 * that a model editing prose cannot corrupt the state the guardrails depend on.
 */
export function renderHypotheses(registry: Registry): string {
  const open = registry.hypotheses.filter((h) => h.status === "open");
  const resolved = registry.hypotheses.filter((h) => h.status !== "open");

  const lines: string[] = [
    "# Hypotheses",
    "",
    "<!-- Generated from /notes/_registry.json. Edits here are overwritten. -->",
    "",
    `## Open (${open.length})`,
    "",
  ];

  if (open.length === 0) {
    lines.push("_None open._", "");
  }

  for (const h of open) {
    lines.push(
      `### ${h.id}`,
      "",
      `- **Statement:** ${h.statement}`,
      `- **Prediction:** ${h.prediction}`,
      `- **Falsifier:** ${h.falsifier}`,
      `- **Data required:** ${h.data_required} (${h.threshold.n} ${h.threshold.level}s)`,
      `- **Confounds:** ${h.confounds.join("; ")}`,
      `- **Registered:** ${h.registered} against ${h.basis.round_ids.length} visible rounds`,
      "",
    );
  }

  lines.push(`## Resolved (${resolved.length})`, "");

  if (resolved.length === 0) {
    lines.push("_None yet._", "");
  }

  for (const h of resolved) {
    const effect = h.evidence ? ` — ${formatEffect(h.evidence.effect_strokes)}, n=${h.evidence.n}` : "";
    lines.push(`- \`${h.id}\` **${h.verdict ?? h.status}**${effect} (${h.resolved ?? "?"})`);
  }
  lines.push("");

  return lines.join("\n");
}

export function formatEffect(strokes: number): string {
  const sign = strokes >= 0 ? "+" : "";
  return `${sign}${strokes.toFixed(2)} strokes`;
}
