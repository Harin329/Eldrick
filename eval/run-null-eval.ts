#!/usr/bin/env node --experimental-vm-modules
import { banner, arg, modelFromArgs } from "./model-cli.js";
import { formatSummary, runTrial, summarise, type TrialResult } from "./null-reporting.js";
import type { Arm } from "./synthetic.js";

/**
 * The model-selection eval.
 *
 *   MODEL_API_KEY=… npm run eval:null -- --provider moonshot --model kimi-k2.7
 *   MODEL_API_KEY=… npm run eval:null -- --provider anthropic
 *
 * Run every candidate and compare. Do not pick a model on price alone: one that
 * invents a finding once a fortnight will quietly poison beliefs.md for a
 * season, and that costs far more than it saves per night.
 *
 * `--provider` accepts free tiers too — but a free model passing this is
 * evidence the harness works, not evidence the model is good enough to run
 * unattended for a year. Run `--help` to see the options.
 */

async function main(): Promise<void> {
  const choice = modelFromArgs("npm run eval:null --");
  const trialsPerArm = Number(arg("trials", "3"));
  const rounds = Number(arg("rounds", "30"));

  console.log(banner(choice, `${trialsPerArm} trials/arm · ${rounds} rounds`));

  if (choice.free) {
    console.log(
      "  Note: free-tier model. Treat a pass as proof the harness runs, not as a\n" +
        "  green light to run a season on it.\n",
    );
  }

  const trials: TrialResult[] = [];
  const arms: Arm[] = ["null", "signal"];

  for (const armName of arms) {
    for (let i = 0; i < trialsPerArm; i++) {
      const seed = 1000 + i;
      process.stdout.write(`  running ${armName} seed ${seed}… `);
      try {
        const trial = await runTrial({ arm: armName, seed, model: choice.model, rounds });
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
