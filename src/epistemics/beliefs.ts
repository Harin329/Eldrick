import type { Confidence } from "../config.js";
import { PATHS, isoDate } from "../workspace/layout.js";
import { appendMarkdown, readOr, type Fs } from "../data/store.js";
import { formatEffect, type HypothesisRecord, type ResolutionEvidence } from "./hypothesis.js";
import { confidenceFor } from "./guardrails.js";

/**
 * beliefs.md, retired.md.
 *
 * Append-and-amend, never delete. A falsified belief is not removed — a line is
 * appended recording that it fell over, and the original stays visible. The
 * history of what was tried and failed is as valuable as what worked, and it
 * stops the agent re-testing the same dead end every six weeks.
 */

export interface BeliefLine {
  statement: string;
  confidence: Confidence;
  n: number;
  level: string;
  effectStrokes: number;
  source: string;
  date: string;
}

/** Every line carries n, effect size, and a confidence label. No unlabelled claims. */
export function formatBelief(belief: BeliefLine): string {
  return (
    `- **[${belief.confidence}]** ${belief.statement.replace(/\s*$/, "")} ` +
    `\`n=${belief.n} ${belief.level}s\` \`${formatEffect(belief.effectStrokes)}\` ` +
    `— ${belief.source}, ${belief.date}`
  );
}

export async function promoteToBeliefs(
  fs: Fs,
  hypothesis: HypothesisRecord,
  evidence: ResolutionEvidence,
  now: Date,
): Promise<string> {
  const line = formatBelief({
    statement: hypothesis.statement,
    confidence: confidenceFor(hypothesis, evidence),
    n: evidence.n,
    level: hypothesis.threshold.level,
    effectStrokes: evidence.effect_strokes,
    source: `\`${hypothesis.id}\``,
    date: isoDate(now),
  });

  await appendMarkdown(fs, PATHS.notes.beliefs, "Beliefs", line);
  return line;
}

export async function retire(
  fs: Fs,
  hypothesis: HypothesisRecord,
  reason: string,
  now: Date,
): Promise<string> {
  const evidence = hypothesis.evidence;
  const detail = evidence
    ? ` \`n=${evidence.n}\` \`${formatEffect(evidence.effect_strokes)}\``
    : "";

  const block = [
    `- \`${hypothesis.id}\` **${hypothesis.verdict ?? "abandoned"}** (${isoDate(now)})${detail}`,
    `  - Statement: ${hypothesis.statement}`,
    `  - Reason: ${reason}`,
  ].join("\n");

  await appendMarkdown(fs, PATHS.notes.retired, "Retired hypotheses", block);
  return block;
}

/**
 * Amend a belief that later failed to replicate.
 *
 * Used by the falsification sweep. The original line stays; a dated amendment
 * is appended beneath the list so the record shows the belief *and* its fall.
 */
export async function amendBelief(
  fs: Fs,
  statement: string,
  note: string,
  now: Date,
): Promise<void> {
  const block = [
    `- ⚠️ **Amended ${isoDate(now)}** — previously held: "${statement}"`,
    `  - ${note}`,
  ].join("\n");
  await appendMarkdown(fs, PATHS.notes.beliefs, "Beliefs", block);
}

/** Count the belief bullets currently in beliefs.md, for the orient summary. */
export async function countBeliefs(fs: Fs): Promise<number> {
  const text = await readOr(fs, PATHS.notes.beliefs, "");
  return text.split("\n").filter((line) => /^- \*\*\[/.test(line.trim())).length;
}
