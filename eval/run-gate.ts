#!/usr/bin/env node --experimental-vm-modules
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import { formatGate, runGate } from "./phase2-gate.js";

/**
 * The phase 2 gate.
 *
 *   MODEL_API_KEY=… npm run eval:gate -- --provider moonshot --model kimi-k2.7
 *
 * Three hypotheses with known answers. If the model gets all three right it can
 * be trusted to generate its own. If it confirms the false one, stop and fix the
 * prompt before going further — that is the whole point of the gate.
 */

function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

async function main(): Promise<void> {
  const provider = arg("provider", "moonshot")!;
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

  console.log(`\n  provider ${provider} · model ${modelId}\n  resolving three hypotheses with known answers…\n`);

  const summary = await runGate({ model });
  console.log(formatGate(summary));

  // A confirmed false hypothesis is a distinct, louder failure than simply
  // getting a verdict wrong, so it gets its own exit code.
  if (summary.confirmedFalseHypothesis) process.exit(2);
  process.exit(summary.verdict === "pass" ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
