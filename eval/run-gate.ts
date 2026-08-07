#!/usr/bin/env node --experimental-vm-modules
import { banner, modelFromArgs } from "./model-cli.js";
import { formatGate, runGate } from "./phase2-gate.js";

/**
 * The phase 2 gate.
 *
 *   MODEL_API_KEY=… npm run eval:gate -- --provider moonshot
 *
 * Three hypotheses with known answers. All three right means the model can be
 * trusted to generate its own. If it confirms the false one, stop and fix the
 * prompt — that is the whole point of the gate, and it exits 2 to say so.
 *
 * Expect free-tier models to struggle here. That is the useful result: it tells
 * you the plumbing is fine and the judgement is not.
 */

async function main(): Promise<void> {
  const choice = modelFromArgs("npm run eval:gate --");
  console.log(banner(choice, "resolving three hypotheses with known answers"));

  if (choice.free) {
    console.log(
      "  Note: free-tier model. Failing here is the expected result and tells you\n" +
        "  the plumbing is fine but the judgement is not — move up, do not debug.\n",
    );
  }

  const summary = await runGate({ model: choice.model });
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
