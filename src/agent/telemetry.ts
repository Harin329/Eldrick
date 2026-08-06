import type { LanguageModelUsage } from "ai";

/**
 * Token accounting, instrumented from night one.
 *
 * A twenty-minute agentic run with a large workspace in context is not cheap,
 * and the number compounds nightly. Per-phase totals make it obvious which
 * phase is the expensive one when the bill arrives.
 */

export interface PhaseUsage {
  phase: string;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  steps: number;
  ms: number;
}

export class Telemetry {
  readonly phases: PhaseUsage[] = [];

  record(phase: string, usage: LanguageModelUsage | undefined, steps: number, ms: number): void {
    this.phases.push({
      phase,
      inputTokens: usage?.inputTokens ?? 0,
      outputTokens: usage?.outputTokens ?? 0,
      totalTokens: usage?.totalTokens ?? 0,
      steps,
      ms,
    });
  }

  get totals(): { inputTokens: number; outputTokens: number; totalTokens: number; steps: number; ms: number } {
    return this.phases.reduce(
      (acc, phase) => ({
        inputTokens: acc.inputTokens + phase.inputTokens,
        outputTokens: acc.outputTokens + phase.outputTokens,
        totalTokens: acc.totalTokens + phase.totalTokens,
        steps: acc.steps + phase.steps,
        ms: acc.ms + phase.ms,
      }),
      { inputTokens: 0, outputTokens: 0, totalTokens: 0, steps: 0, ms: 0 },
    );
  }

  summary(): string {
    const totals = this.totals;
    const parts = this.phases
      .filter((phase) => phase.totalTokens > 0)
      .map((phase) => `${phase.phase} ${phase.totalTokens}`);
    return `${totals.totalTokens} tokens (${parts.join(", ") || "none"}), ${totals.steps} steps, ${Math.round(totals.ms / 1000)}s`;
  }
}
