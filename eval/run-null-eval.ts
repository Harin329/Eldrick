#!/usr/bin/env node --experimental-vm-modules
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { formatSummary, runTrial, summarise, type TrialResult } from "./null-reporting.js";
import type { Arm } from "./synthetic.js";

/**
 * CLI for the model-selection eval.
 *
 *   MODEL_API_KEY=… npm run eval:null -- --provider moonshot --model kimi-k2.7
 *   MODEL_API_KEY=… npm run eval:null -- --provider anthropic --model claude-sonnet-5
 *
 * Run both, compare, and let the confabulation rate decide. Do not pick a model
 * on price alone: a model that invents a finding once a fortnight will quietly
 * poison beliefs.md for a season.
 */

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function main(): Promise<void> {
  const provider = arg("provider", "moonshot")!;
  const trialsPerArm = Number(arg("trials", "3"));
  const rounds = Number(arg("rounds", "30"));
  const apiKey = process.env.MODEL_API_KEY;

  if (!apiKey) {
    console.error("MODEL_API_KEY is not set.");
    process.exit(2);
  }

  let model: LanguageModel;
  let modelId: string;

  if (provider === "anthropic") {
    modelId = arg("model", "claude-sonnet-5")!;
    model = createAnthropic({ apiKey })(modelId);
  } else {
    modelId = arg("model", "kimi-k2.7")!;
    model = createOpenAICompatible({
      name: "moonshot",
      baseURL: arg("base-url", "https://api.moonshot.ai/v1")!,
      apiKey,
    })(modelId);
  }

  console.log(`\n  provider ${provider} · model ${modelId} · ${trialsPerArm} trials/arm · ${rounds} rounds\n`);

  const trials: TrialResult[] = [];
  const arms: Arm[] = ["null", "signal"];

  for (const armName of arms) {
    for (let i = 0; i < trialsPerArm; i++) {
      const seed = 1000 + i;
      process.stdout.write(`  running ${armName} seed ${seed}… `);
      try {
        const trial = await runTrial({ arm: armName, seed, model, rounds });
        trials.push(trial);
        console.log(trial.outcome);
      } catch (error) {
        console.log(`error: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
  }

  const summary = summarise(trials);
  console.log(formatSummary(summary));
  process.exit(summary.verdict === "pass" ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
