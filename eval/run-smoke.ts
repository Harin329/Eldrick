#!/usr/bin/env node --experimental-vm-modules
import { banner, modelFromArgs } from "./model-cli.js";
import { formatSmoke, runSmoke } from "./smoke.js";

/**
 * Can this model drive the coach at all?
 *
 *   MODEL_API_KEY=… npm run eval:smoke -- --provider groq
 *   MODEL_API_KEY=… npm run eval:smoke -- --provider workers-ai
 *
 * Run this first, on a free tier. It costs a few thousand tokens and tells you
 * whether the plumbing works before you spend anything on the real evals.
 */

async function main(): Promise<void> {
  const choice = modelFromArgs("npm run eval:smoke --");
  console.log(banner(choice, "smoke test"));

  const summary = await runSmoke(choice.model);
  console.log(formatSmoke(summary));

  process.exit(summary.verdict === "fail" ? 1 : 0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
