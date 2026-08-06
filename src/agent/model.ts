import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { Env } from "../env.js";

/**
 * Model selection.
 *
 * The plan's priority order is: reliable tool use over long multi-step runs,
 * willingness to report nulls, token efficiency, then raw reasoning. Both
 * candidates sit behind this one function so the null-reporting eval can swap
 * providers without touching the loop.
 *
 * Do not pick a provider from vibes — run `npm run eval:null` against both and
 * let the confabulation rate decide. See eval/README.md.
 */

export type ProviderName = "moonshot" | "anthropic";

export interface ModelChoice {
  model: LanguageModel;
  provider: ProviderName;
  modelId: string;
}

export function createModel(env: Env): ModelChoice {
  const provider = (env.COACH_MODEL_PROVIDER?.trim() || "moonshot") as ProviderName;
  const apiKey = env.MODEL_API_KEY;

  if (!apiKey) {
    throw new Error(
      "MODEL_API_KEY is not set. Add it with `wrangler secret put MODEL_API_KEY`.",
    );
  }

  if (provider === "anthropic") {
    const modelId = env.COACH_MODEL_ID?.trim() || "claude-sonnet-5";
    const anthropic = createAnthropic({ apiKey });
    return { model: anthropic(modelId), provider, modelId };
  }

  if (provider === "moonshot") {
    const modelId = env.COACH_MODEL_ID?.trim() || "kimi-k2.7";
    const moonshot = createOpenAICompatible({
      name: "moonshot",
      baseURL: env.COACH_MODEL_BASE_URL?.trim() || "https://api.moonshot.ai/v1",
      apiKey,
    });
    return { model: moonshot(modelId), provider, modelId };
  }

  throw new Error(`Unknown COACH_MODEL_PROVIDER "${provider}" (expected "moonshot" or "anthropic")`);
}
