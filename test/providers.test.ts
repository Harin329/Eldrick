import { describe, expect, it } from "vitest";
import { createModel, createModelFrom } from "../src/agent/model.js";
import {
  PROVIDERS,
  PROVIDER_NAMES,
  describeProvider,
  freeProviders,
  isProviderName,
  resolveBaseUrl,
} from "../src/agent/providers.js";
import type { Env } from "../src/env.js";

describe("provider registry", () => {
  it("offers free tiers for rehearsing and paid options for running a season", () => {
    const free = freeProviders();
    expect(free.length).toBeGreaterThanOrEqual(2);
    expect(free).toContain("workers-ai");
    expect(PROVIDER_NAMES).toContain("moonshot");
    expect(PROVIDER_NAMES).toContain("anthropic");
  });

  it("gives every provider a default model and a link to get a key", () => {
    for (const name of PROVIDER_NAMES) {
      const preset = PROVIDERS[name];
      expect(preset.defaultModel, `${name} default model`).toBeTruthy();
      expect(preset.keysAt, `${name} key url`).toMatch(/^https:\/\//);
      expect(preset.notes.length, `${name} notes`).toBeGreaterThan(20);
    }
  });

  it("gives every OpenAI-compatible provider a base URL", () => {
    for (const name of PROVIDER_NAMES) {
      // Native-SDK providers supply their own endpoint.
      if (PROVIDERS[name].transport !== "openai") continue;
      expect(PROVIDERS[name].baseUrl, `${name} base url`).toMatch(/^https:\/\//);
    }
  });

  it("lists gemini first, since that is where the docs send you", () => {
    expect(PROVIDER_NAMES[0]).toBe("gemini");
  });

  it("reaches Gemini through the native SDK, not the OpenAI shim", () => {
    // The shim is fussier about tool schemas, and every phase of the loop is
    // tool calls. Regressing this would be a quiet, hard-to-diagnose failure.
    expect(PROVIDERS.gemini.transport).toBe("google");
    expect(PROVIDERS.gemini.baseUrl).toBe("");
  });

  it("recognises known names and rejects unknown ones", () => {
    expect(isProviderName("groq")).toBe(true);
    expect(isProviderName("gemini")).toBe(true);
    expect(isProviderName("definitely-not-a-provider")).toBe(false);
  });

  it("describes a provider for CLI help", () => {
    expect(describeProvider("groq")).toContain("free tier");
    expect(describeProvider("moonshot")).toContain("paid");
  });
});

describe("resolveBaseUrl", () => {
  it("returns the preset URL when nothing is overridden", () => {
    expect(resolveBaseUrl("groq", undefined, undefined)).toBe(PROVIDERS.groq.baseUrl);
  });

  it("returns empty for native providers, meaning 'use the SDK default'", () => {
    expect(resolveBaseUrl("gemini", undefined, undefined)).toBe("");
  });

  it("still lets a native provider be pointed at a gateway", () => {
    expect(resolveBaseUrl("gemini", "https://gateway.test/v1", undefined)).toBe(
      "https://gateway.test/v1",
    );
  });

  it("prefers an explicit override, which is how a stale preset gets fixed", () => {
    expect(resolveBaseUrl("groq", "https://example.test/v1", undefined)).toBe(
      "https://example.test/v1",
    );
  });

  it("ignores a blank override", () => {
    expect(resolveBaseUrl("groq", "   ", undefined)).toBe(PROVIDERS.groq.baseUrl);
  });

  it("substitutes the Cloudflare account id for workers-ai", () => {
    expect(resolveBaseUrl("workers-ai", undefined, "abc123")).toBe(
      "https://api.cloudflare.com/client/v4/accounts/abc123/ai/v1",
    );
  });

  it("explains itself rather than producing a broken URL", () => {
    expect(() => resolveBaseUrl("workers-ai", undefined, undefined)).toThrow(
      /CLOUDFLARE_ACCOUNT_ID/,
    );
    expect(() => resolveBaseUrl("workers-ai", undefined, "  ")).toThrow(/account id/);
  });

  it("lets a fully-resolved override bypass the account id entirely", () => {
    expect(resolveBaseUrl("workers-ai", "https://gateway.test/v1", undefined)).toBe(
      "https://gateway.test/v1",
    );
  });
});

describe("createModelFrom", () => {
  it("builds every provider in the registry", () => {
    for (const name of PROVIDER_NAMES) {
      const choice = createModelFrom({
        provider: name,
        apiKey: "test-key",
        accountId: "acct",
      });
      expect(choice.provider, `${name}`).toBe(name);
      expect(choice.modelId, `${name}`).toBe(PROVIDERS[name].defaultModel);
      expect(choice.model, `${name}`).toBeDefined();
    }
  });

  it("flags which choices are free tiers so callers can warn", () => {
    expect(createModelFrom({ provider: "groq", apiKey: "k" }).free).toBe(true);
    expect(createModelFrom({ provider: "moonshot", apiKey: "k" }).free).toBe(false);
  });

  it("honours an explicit model id", () => {
    const choice = createModelFrom({
      provider: "groq",
      modelId: "moonshotai/kimi-k2-instruct",
      apiKey: "k",
    });
    expect(choice.modelId).toBe("moonshotai/kimi-k2-instruct");
  });

  it("points at where to get a key when one is missing", () => {
    expect(() => createModelFrom({ provider: "groq", apiKey: "" })).toThrow(
      /console\.groq\.com/,
    );
  });
});

describe("createModel from Worker env", () => {
  it("defaults to a free provider so an unconfigured deploy costs nothing", () => {
    const choice = createModel({ MODEL_API_KEY: "k" } as Env);
    expect(choice.provider).toBe("gemini");
    expect(choice.free).toBe(true);
  });

  it("selects a paid provider when configured", () => {
    const choice = createModel({
      MODEL_API_KEY: "k",
      COACH_MODEL_PROVIDER: "moonshot",
    } as Env);
    expect(choice.provider).toBe("moonshot");
    expect(choice.free).toBe(false);
  });

  it("treats blank overrides as unset rather than as empty URLs", () => {
    const choice = createModel({
      MODEL_API_KEY: "k",
      COACH_MODEL_PROVIDER: "gemini",
      COACH_MODEL_ID: "   ",
      COACH_MODEL_BASE_URL: "   ",
    } as Env);
    expect(choice.modelId).toBe(PROVIDERS.gemini.defaultModel);
  });

  it("resolves workers-ai through the account id", () => {
    const choice = createModel({
      MODEL_API_KEY: "k",
      COACH_MODEL_PROVIDER: "workers-ai",
      CLOUDFLARE_ACCOUNT_ID: "acct-1",
    } as Env);
    expect(choice.provider).toBe("workers-ai");
  });

  it("lists the valid options when the provider name is wrong", () => {
    expect(() =>
      createModel({ MODEL_API_KEY: "k", COACH_MODEL_PROVIDER: "gpt5" } as Env),
    ).toThrow(/moonshot/);
  });

  it("says how to set the key when it is missing", () => {
    expect(() => createModel({} as Env)).toThrow(/wrangler secret put/);
  });
});
