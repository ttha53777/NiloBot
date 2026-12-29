// The Chat Completions API that OpenAI started and most others copied: OpenRouter, Ollama,
// vLLM, llama.cpp, LM Studio. Copies differ in small ways, so this reads replies leniently and
// uses only what they all support. For example, Ollama ignores `tool_choice`.
import { randomUUID } from "node:crypto";
import type { Message, ToolCall } from "@nilobot/core";
import { ModelError, type ModelAdapter, type ModelReply, type ModelRequest } from "./adapter.js";

interface ApiError {
  code?: number | string | null;
  message?: string;
}

export interface Chunk {
  error?: ApiError | string;
  choices?: {
    finish_reason?: string | null;
    delta?: {
      content?: string | null;
      tool_calls?: {
        index?: number;
        id?: string | null;
        function?: { name?: string | null; arguments?: string | null };
      }[];
      reasoning_details?: ReasoningPart[];
    };
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    prompt_tokens_details?: { cached_tokens?: number } | null;
    /** Only OpenRouter sends this. */
    cost?: number;
  } | null;
}

type ReasoningPart = Record<string, unknown>;

export const chatCompletions: ModelAdapter = async (request) => {
  const { signal } = request;
  const started = performance.now();
  const response = await send(request);
  if (!response.ok) {
    const { message } = describe(await response.json().catch(() => null));
    throw httpError(response.status, message);
  }

  const reply: ModelReply = {
    text: "",
    toolCalls: [],
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    cost: null,
    firstOutputMs: 0,
  };
  const calls = new Map<number, ToolCall>();
  const reasoning: ReasoningPart[] = [];
  let finished = false;
  let metered = false;

  try {
    for await (const chunk of readEvents(response)) {
      // The status was sent before the model started, so later errors arrive here instead.
      if (chunk.error) throw midReplyError(chunk.error);
      const { usage } = chunk;
      if (usage) {
        metered = true;
        reply.inputTokens = usage.prompt_tokens ?? 0;
        reply.outputTokens = usage.completion_tokens ?? 0;
        reply.cachedInputTokens = usage.prompt_tokens_details?.cached_tokens ?? 0;
        reply.cost = usage.cost ?? null;
      }
      const choice = chunk.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason === "error") throw midReplyError("The provider failed");
      if (choice.finish_reason) finished = true;
      const { content, tool_calls, reasoning_details } = choice.delta ?? {};
      if (content || tool_calls?.length) reply.firstOutputMs ||= performance.now() - started;
      if (content) {
        reply.text += content;
        request.onText?.(content);
      }
      for (const [offset, part] of (tool_calls ?? []).entries()) {
        const index = part.index ?? offset;
        const call = calls.get(index) ?? { id: "", name: "", arguments: "" };
        call.id ||= part.id ?? "";
        call.name ||= part.function?.name ?? "";
        call.arguments += part.function?.arguments ?? "";
        calls.set(index, call);
      }
      for (const part of reasoning_details ?? []) addReasoning(reasoning, part);
    }
  } catch (error) {
    if (error instanceof ModelError) throw error;
    throw new ModelError(signal.aborted ? "The model took too long" : "The reply broke off", {
      retryable: true,
      maybeCharged: true,
      cause: error,
    });
  }
  if (!finished) {
    throw new ModelError("The reply broke off", { retryable: true, maybeCharged: true });
  }

  const seen = new Set<string>();
  reply.toolCalls = [...calls.values()].map((call) => {
    // Some servers leave the ID out or repeat it, and then results cannot be matched to calls.
    const id = call.id && !seen.has(call.id) ? call.id : `call_${randomUUID()}`;
    seen.add(id);
    return { ...call, id };
  });
  if (!reply.text.trim() && reply.toolCalls.length === 0) {
    throw new ModelError("The reply was empty", { retryable: true, maybeCharged: true });
  }
  if (reasoning.length > 0) reply.modelNotes = reasoning;
  if (!metered) {
    // Better a rough number than none: without it, the call would count as free.
    reply.inputTokens = estimateTokens([request.messages, request.tools]);
    reply.outputTokens = estimateTokens([reply.text, reply.toolCalls]);
  }
  return reply;
};

async function send({ route, messages, tools, maxOutputTokens, signal }: ModelRequest) {
  const body = {
    ...route.extraBody,
    model: route.model,
    messages: messages.map((message) => toApi(message, route.model)),
    ...(tools.length > 0 && { tools: tools.map((tool) => ({ type: "function", function: tool })) }),
    max_tokens: maxOutputTokens,
    stream: true,
    stream_options: { include_usage: true },
  };
  try {
    // The address comes from our own configuration, and local models live on private addresses.
    // eslint-disable-next-line no-restricted-globals
    return await fetch(`${route.baseUrl}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(route.apiKey && { authorization: `Bearer ${route.apiKey}` }),
      },
      body: JSON.stringify(body),
      signal,
      redirect: "error", // A redirect could carry the conversation somewhere else.
    });
  } catch (error) {
    const code = (error as { cause?: { code?: string } }).cause?.code;
    const neverConnected = code === "ECONNREFUSED" || code === "ENOTFOUND";
    throw new ModelError(
      neverConnected ? `Nothing answers at ${route.baseUrl}` : "The model did not answer",
      { retryable: true, maybeCharged: !neverConnected, cause: error },
    );
  }
}

function toApi(message: Message, model: string): Record<string, unknown> {
  switch (message.role) {
    case "tool":
      return { role: "tool", tool_call_id: message.callId, content: message.text };
    case "assistant": {
      const { text, toolCalls, modelNotes } = message;
      return {
        role: "assistant",
        content: text || null,
        ...(toolCalls.length > 0 && {
          tool_calls: toolCalls.map(({ id, name, arguments: input }) => ({
            id,
            type: "function",
            // Some servers reject the whole conversation over one malformed call.
            function: { name, arguments: isJson(input) ? input : "{}" },
          })),
        }),
        ...(modelNotes?.model === model && { reasoning_details: modelNotes.value }),
      };
    }
    default:
      return { role: message.role, content: message.text };
  }
}

/** Reads server-sent events. A server that ignores `stream` answers with plain JSON instead. */
async function* readEvents(response: Response): AsyncGenerator<Chunk> {
  if (!/event-stream/i.test(response.headers.get("content-type") ?? "")) {
    const { message } = describe(await response.json().catch(() => null));
    throw new ModelError(message, { retryable: true, maybeCharged: true });
  }
  yield* eventsIn((response.body ?? []) as AsyncIterable<Uint8Array>);
}

/** Reads the events from the raw bytes of a streamed reply. */
export async function* eventsIn(body: AsyncIterable<Uint8Array>): AsyncGenerator<Chunk> {
  const decoder = new TextDecoder();
  let buffer = "";
  for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      const data = /^data: ?(.*)$/.exec(line)?.[1];
      if (data === undefined) continue; // Comments keep the connection alive.
      if (data === "[DONE]") return;
      yield JSON.parse(data) as Chunk;
    }
  }
}

/** Joins the pieces of one thought. Everything else must go back exactly as it came. */
function addReasoning(parts: ReasoningPart[], next: ReasoningPart): void {
  const last = parts.at(-1);
  const field = next["type"] === "reasoning.summary" ? "summary" : "text";
  if (
    last &&
    next["type"] !== "reasoning.encrypted" &&
    last["type"] === next["type"] &&
    last["index"] === next["index"]
  ) {
    const joined = `${asText(last[field])}${asText(next[field])}`;
    for (const [key, value] of Object.entries(next)) if (value != null) last[key] = value;
    last[field] = joined;
  } else {
    parts.push({ ...next });
  }
}

const asText = (value: unknown) => (typeof value === "string" ? value : "");

export function httpError(status: number, message: string): ModelError {
  // OpenRouter holds back credit for requests in progress, and gives the rest back when they end.
  const held = status === 402 && /in-flight/i.test(message);
  const busy = status === 429 || status === 503 || held;
  const refused = status < 500 && status !== 408;
  return new ModelError(`${status}: ${message}`, {
    retryable: busy || !refused,
    maybeCharged: !busy && !refused,
  });
}

function midReplyError(error: ApiError | string): ModelError {
  const { code, message } = describe({ error });
  const refused = typeof code === "number" && code >= 400 && code < 500;
  return new ModelError(message, {
    retryable: !refused || code === 408 || code === 429,
    maybeCharged: true,
  });
}

function describe(body: unknown): { code: unknown; message: string } {
  const error = (body as { error?: ApiError | string } | null)?.error;
  const { code, message } =
    typeof error === "string" ? { code: null, message: error } : (error ?? {});
  return { code, message: (message ?? "Unexpected answer from the model's server").slice(0, 300) };
}

function isJson(text: string): boolean {
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * A careful guess. English averages about four bytes a token, while code and numbers use fewer.
 */
export function estimateTokens(value: unknown): number {
  return Math.ceil(Buffer.byteLength(JSON.stringify(value)) / 3);
}
