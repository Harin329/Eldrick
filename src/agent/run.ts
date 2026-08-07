import { generateText, stepCountIs, type LanguageModel, type ToolSet } from "ai";
import type { Telemetry } from "./telemetry.js";

/**
 * One phase of a run: a bounded agent loop with a fixed toolset.
 *
 * Phases are separate `generateText` calls rather than one long conversation.
 * That is what makes the tool scoping real — the GENERATE phase cannot call
 * `notify` because the tool is not on the table, not because it was asked
 * nicely — and it keeps a quiet night to a single cheap ORIENT call instead of
 * dragging a six-phase system prompt through the context every time.
 */

export interface PhaseResult {
  text: string;
  steps: number;
  finishReason: string;
}

export async function runPhase(options: {
  phase: string;
  model: LanguageModel;
  system: string;
  prompt: string;
  tools: ToolSet;
  maxSteps: number;
  telemetry: Telemetry;
}): Promise<PhaseResult> {
  const startedAt = Date.now();

  const result = await generateText({
    model: options.model,
    system: options.system,
    prompt: options.prompt,
    tools: options.tools,
    stopWhen: stepCountIs(options.maxSteps),
  });

  options.telemetry.record(
    options.phase,
    result.totalUsage,
    result.steps.length,
    Date.now() - startedAt,
  );

  return {
    text: result.text,
    steps: result.steps.length,
    finishReason: result.finishReason,
  };
}
