import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { Env } from "../env.js";
import {
  PROVIDERS,
  isProviderName,
  resolveBaseUrl,
  type ProviderName,
} from "./providers.js";

/**
 * Model selection.
 *
 * The plan's priority order is: reliable tool use over long multi-step runs,
 * willingness to report nulls, token efficiency, then raw reasoning. Every
 * candidate sits behind this one function so the evals exercise exactly the
 * model that will run in production.
 *
 * Do not pick a provider from vibes — run `npm run eval:gate` and
 * `npm run eval:null` against each and let the results decide. Free tiers exist
 * here to prove the wiring before you spend anything; see eval/README.md.
 */

export interface ModelConfig {
  provider: ProviderName;
  modelId?: string;
  baseUrl?: string;
  apiKey: string;
  /** Required by Workers AI, whose base URL is account-scoped. */
  accountId?: string;
}

export interface ModelChoice {
  model: LanguageModel;
  provider: ProviderName;
  modelId: string;
  /** True for providers with a usable free tier, so callers can say so. */
  free: boolean;
}

/** Build a model from an explicit config. Shared by the Worker and the evals. */
export function createModelFrom(config: ModelConfig): ModelChoice {
  const preset = PROVIDERS[config.provider];
  const modelId = config.modelId?.trim() || preset.defaultModel;
  const free = preset.cost === "free-tier";

  if (!config.apiKey) {
    throw new Error(
      `No API key for ${preset.label}. Get one at ${preset.keysAt}, then set ` +
        `MODEL_API_KEY.`,
    );
  }

  if (config.provider === "anthropic") {
    return {
      model: createAnthropic({ apiKey: config.apiKey })(modelId),
      provider: config.provider,
      modelId,
      free,
    };
  }

  // Everything else speaks the OpenAI wire format, so one code path covers
  // Moonshot, Groq, Gemini, OpenRouter and Workers AI — no extra dependencies
  // and no per-vendor SDK version to keep in step.
  const provider = createOpenAICompatible({
    name: config.provider,
    baseURL: resolveBaseUrl(config.provider, config.baseUrl, config.accountId),
    apiKey: config.apiKey,
  });

  return { model: provider(modelId), provider: config.provider, modelId, free };
}

/** Build a model from Worker environment variables. */
export function createModel(env: Env): ModelChoice {
  const name = env.COACH_MODEL_PROVIDER?.trim() || "moonshot";

  if (!isProviderName(name)) {
    throw new Error(
      `Unknown COACH_MODEL_PROVIDER "${name}". Expected one of: ` +
        `${Object.keys(PROVIDERS).join(", ")}.`,
    );
  }

  const apiKey = env.MODEL_API_KEY;
  if (!apiKey) {
    throw new Error(
      "MODEL_API_KEY is not set. Add it with `wrangler secret put MODEL_API_KEY`.",
    );
  }

  return createModelFrom({
    provider: name,
    modelId: env.COACH_MODEL_ID,
    baseUrl: env.COACH_MODEL_BASE_URL,
    apiKey,
    accountId: env.CLOUDFLARE_ACCOUNT_ID,
  });
}
