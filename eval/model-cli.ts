import { createModelFrom, type ModelChoice } from "../src/agent/model.js";
import {
  PROVIDERS,
  PROVIDER_NAMES,
  describeProvider,
  isProviderName,
} from "../src/agent/providers.js";

/**
 * Shared CLI plumbing for the eval runners.
 *
 * Both evals resolve models through exactly the same factory the Worker uses,
 * so a model that passes the gate is the model that runs the season.
 */

/**
 * Default to a free tier. Every eval is meant to be rehearsed at zero cost
 * before a paid model is pointed at it, and defaulting to a paid provider
 * invites an accidental bill on someone's first command.
 */
export const DEFAULT_PROVIDER = "gemini";

export function arg(name: string, fallback?: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  const value = index >= 0 ? process.argv[index + 1] : undefined;
  return value && !value.startsWith("--") ? value : fallback;
}

export function flag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

export function usage(command: string): string {
  const lines = [
    "",
    `  ${command} --provider <name> [--model <id>] [--base-url <url>]`,
    "",
    "  Providers:",
    "",
  ];

  for (const name of PROVIDER_NAMES) {
    const marker = PROVIDERS[name].cost === "free-tier" ? "·" : " ";
    lines.push(`   ${marker} ${describeProvider(name)}`);
  }

  lines.push(
    "",
    "  · = has a free tier. Start there to prove the wiring, then re-run",
    "    against a paid model before trusting any of its conclusions.",
    "",
    "  Environment:",
    "    MODEL_API_KEY           required",
    "    CLOUDFLARE_ACCOUNT_ID   required for workers-ai",
    "",
  );

  return lines.join("\n");
}

/** Resolve a model from CLI arguments, or exit with a useful message. */
export function modelFromArgs(command: string): ModelChoice {
  if (flag("help") || flag("h")) {
    console.log(usage(command));
    process.exit(0);
  }

  const name = arg("provider", DEFAULT_PROVIDER)!;

  if (!isProviderName(name)) {
    console.error(`\n  Unknown provider "${name}".`);
    console.error(usage(command));
    process.exit(2);
  }

  const apiKey = process.env.MODEL_API_KEY;
  if (!apiKey) {
    console.error(
      `\n  MODEL_API_KEY is not set. Get a key for ${PROVIDERS[name].label} at ` +
        `${PROVIDERS[name].keysAt}\n`,
    );
    process.exit(2);
  }

  try {
    return createModelFrom({
      provider: name,
      modelId: arg("model"),
      baseUrl: arg("base-url"),
      apiKey,
      accountId: process.env.CLOUDFLARE_ACCOUNT_ID,
    });
  } catch (error) {
    console.error(`\n  ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(2);
  }
}

export function banner(choice: ModelChoice, extra = ""): string {
  const preset = PROVIDERS[choice.provider];
  const tag = choice.free ? " · free tier" : "";
  return `\n  ${preset.label} · ${choice.modelId}${tag}${extra ? ` · ${extra}` : ""}\n`;
}
