import type { LanguageModelV4GenerateResult } from "@ai-sdk/provider";

/**
 * Shared pieces for driving the evals with scripted models.
 *
 * Provider-level result types are structured rather than flat — `finishReason`
 * is an object and `usage` nests its token counts — so these keep the mocks
 * readable and in one place.
 */

export function usage(input: number, output: number): LanguageModelV4GenerateResult["usage"] {
  return {
    inputTokens: { total: input, noCache: input, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: output, text: output, reasoning: 0 },
  };
}

export function textResult(text: string): LanguageModelV4GenerateResult {
  return {
    finishReason: { unified: "stop", raw: "stop" },
    usage: usage(100, 20),
    content: [{ type: "text", text }],
    warnings: [],
  };
}

export function toolCallResult(
  id: string,
  toolName: string,
  input: unknown,
): LanguageModelV4GenerateResult {
  return {
    finishReason: { unified: "tool-calls", raw: "tool_calls" },
    usage: usage(100, 40),
    content: [
      {
        type: "tool-call",
        toolCallId: id,
        toolName,
        input: JSON.stringify(input),
      },
    ],
    warnings: [],
  };
}

/** Tool names offered on this call. */
export function availableTools(options: { tools?: unknown }): Set<string> {
  return new Set(
    ((options.tools ?? []) as Array<{ name?: string }>).map((tool) => tool.name ?? ""),
  );
}

/**
 * How many tool results the conversation already contains.
 *
 * Lets a mock behave differently on its second turn — which is how you
 * distinguish a model that can chain dependent calls from one that cannot.
 */
export function toolResultCount(options: { prompt?: unknown }): number {
  const messages = (options.prompt ?? []) as Array<{ role?: string; content?: unknown }>;
  let count = 0;
  for (const message of messages) {
    if (message.role !== "tool") continue;
    const content = message.content;
    count += Array.isArray(content) ? content.length : 1;
  }
  return count;
}
