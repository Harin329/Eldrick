/**
 * The model provider registry.
 *
 * One place that both the Worker and the evals read, so a model that passed the
 * gate is definitely the model that runs in production.
 *
 * Several of these have genuine free tiers, which exist here for one purpose:
 * proving the plumbing works — tools are callable, guardrails fire, files get
 * written — before spending anything. That is a different question from whether
 * a model is good enough to run the season, and the two should not be confused.
 * See `docs/RUNBOOK.md` §"Testing on a free tier first".
 *
 * A warning worth taking seriously: the plan's first priority is reliable tool
 * use over long multi-step runs, and that is exactly what small free models are
 * worst at. Expect a free model to smoke-test fine and then fail the phase 2
 * gate. That is a useful result, not a broken setup.
 *
 * Base URLs and model ids drift. Both are overridable — `COACH_MODEL_BASE_URL`
 * and `COACH_MODEL_ID` in the Worker, `--base-url` and `--model` in the evals —
 * and `npm run eval:smoke` tells you immediately if a preset has gone stale.
 */

export const PROVIDERS = {
  gemini: {
    label: "Google Gemini",
    // Native provider — the SDK supplies the endpoint. Set COACH_MODEL_BASE_URL
    // or --base-url only to route through a proxy or gateway.
    baseUrl: "",
    transport: "google",
    defaultModel: "gemini-2.5-flash",
    cost: "free-tier",
    needsAccountId: false,
    keysAt: "https://aistudio.google.com/apikey",
    notes:
      "Genuine free tier with daily limits, and the best-supported free option " +
      "for this system. Deliberately uses the native Google provider rather than " +
      "Google's OpenAI-compatible shim: the shim has historically been fussier " +
      "about tool schemas, and tool calling is the one thing the coach cannot " +
      "compromise on.",
  },
  "workers-ai": {
    label: "Cloudflare Workers AI",
    // {account_id} is substituted from CLOUDFLARE_ACCOUNT_ID.
    baseUrl: "https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1",
    transport: "openai",
    defaultModel: "@cf/meta/llama-3.3-70b-instruct-fp8-fast",
    cost: "free-tier",
    needsAccountId: true,
    keysAt: "https://dash.cloudflare.com/profile/api-tokens",
    notes:
      "Free daily allocation of Neurons. The coach already runs on Cloudflare, " +
      "so this needs no new vendor. Smallest blast radius for a first smoke test.",
  },
  groq: {
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    transport: "openai",
    defaultModel: "llama-3.3-70b-versatile",
    cost: "free-tier",
    needsAccountId: false,
    keysAt: "https://console.groq.com/keys",
    notes:
      "Free tier with rate limits, and very fast. Groq also hosts Kimi K2, so " +
      "you can rehearse against the same model family you would run in " +
      "production — check their model list for the current id.",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    transport: "openai",
    // Free variants carry a :free suffix. Which models are free changes often.
    defaultModel: "deepseek/deepseek-chat-v3.1:free",
    cost: "free-tier",
    needsAccountId: false,
    keysAt: "https://openrouter.ai/keys",
    notes:
      "Routes to many models, some with :free variants. Which ones are free " +
      "rotates, so check the model list and pass --model explicitly rather than " +
      "trusting this default.",
  },
  moonshot: {
    label: "Moonshot (Kimi)",
    baseUrl: "https://api.moonshot.ai/v1",
    transport: "openai",
    defaultModel: "kimi-k2.7",
    cost: "paid",
    needsAccountId: false,
    keysAt: "https://platform.moonshot.ai/console/api-keys",
    notes:
      "The plan's preferred production model: open weights, strong long-horizon " +
      "agentic tool use, roughly a fifth to a sixth the token cost of the closed " +
      "frontier models.",
  },
  anthropic: {
    label: "Anthropic",
    baseUrl: "",
    transport: "anthropic",
    defaultModel: "claude-sonnet-5",
    cost: "paid",
    needsAccountId: false,
    keysAt: "https://console.anthropic.com/settings/keys",
    notes:
      "The alternative if tool-call reliability or null-reporting testing goes " +
      "badly on Moonshot. Uses its own SDK rather than the OpenAI-compatible path.",
  },
} as const satisfies Record<string, ProviderPreset>;

export interface ProviderPreset {
  label: string;
  /**
   * Base URL for OpenAI-compatible providers. Empty for providers reached
   * through their own SDK, which supplies the endpoint themselves.
   */
  baseUrl: string;
  /** How the provider is reached. Most speak the OpenAI wire format. */
  transport: "openai" | "anthropic" | "google";
  defaultModel: string;
  cost: "free-tier" | "paid";
  needsAccountId: boolean;
  keysAt: string;
  notes: string;
}

export type ProviderName = keyof typeof PROVIDERS;

export const PROVIDER_NAMES = Object.keys(PROVIDERS) as ProviderName[];

export function isProviderName(value: string): value is ProviderName {
  return value in PROVIDERS;
}

export function freeProviders(): ProviderName[] {
  return PROVIDER_NAMES.filter((name) => PROVIDERS[name].cost === "free-tier");
}

/** Substitute the Cloudflare account id into a preset base URL. */
export function resolveBaseUrl(
  provider: ProviderName,
  override: string | undefined,
  accountId: string | undefined,
): string {
  const base = override?.trim() || PROVIDERS[provider].baseUrl;

  // Native providers have no preset URL; an empty result means "use the SDK
  // default", which is exactly what an unset override should do.
  if (!base.includes("{account_id}")) return base;

  if (!accountId?.trim()) {
    throw new Error(
      `${PROVIDERS[provider].label} needs your Cloudflare account id. Set ` +
        `CLOUDFLARE_ACCOUNT_ID (it is in the Cloudflare dashboard URL), or pass a ` +
        `fully-resolved --base-url.`,
    );
  }

  return base.replace("{account_id}", accountId.trim());
}

/** One-line description for CLI help and error messages. */
export function describeProvider(name: ProviderName): string {
  const preset = PROVIDERS[name];
  const tag = preset.cost === "free-tier" ? "free tier" : "paid";
  return `${name} — ${preset.label} (${tag}), default model ${preset.defaultModel}`;
}
