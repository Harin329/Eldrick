import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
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

  const choice = { provider: config.provider, modelId, free };
  const baseURL = resolveBaseUrl(config.provider, config.baseUrl, config.accountId);

  switch (preset.transport) {
    case "anthropic":
      return { model: createAnthropic({ apiKey: config.apiKey })(modelId), ...choice };

    case "google":
      // Native rather than Google's OpenAI-compatible shim. The shim has
      // historically been fussier about tool schemas, and every phase of the
      // nightly loop is tool calls — that is not a place to accept friction.
      return {
        model: createGoogleGenerativeAI({
          apiKey: config.apiKey,
          // Only set when overridden; otherwise let the SDK pick the endpoint.
          ...(baseURL ? { baseURL } : {}),
        })(modelId),
        ...choice,
      };

    case "openai":
    default:
      // Moonshot, Groq, OpenRouter and Workers AI all speak the OpenAI wire
      // format, so one code path covers them with nothing but a base URL.
      return {
        model: createOpenAICompatible({
          name: config.provider,
          baseURL,
          apiKey: config.apiKey,
        })(modelId),
        ...choice,
      };
  }
}

/** Build a model from Worker environment variables. */
export function createModel(env: Env): ModelChoice {
  // Free by default, so an unconfigured deploy cannot quietly run up a bill.
  const name = env.COACH_MODEL_PROVIDER?.trim() || "gemini";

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
