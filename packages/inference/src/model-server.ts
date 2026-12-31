// The address Hermes uses as its model (ADR-0012). It looks like any OpenAI-compatible API, but
// we pick the model, charge the company and keep the key to the real one.
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import type { CompanyId } from "@nilobot/core";
import {
  readJson,
  sendError,
  sendJson,
  startPrivateServer,
  type PrivateServer,
  type ServerClient,
} from "@nilobot/core/private-server";
import type { Budget } from "@nilobot/policy";
import type { ModelRoute } from "./adapter.js";
import { estimateTokens, eventsIn, httpError, type Chunk } from "./chat-completions.js";
import { priceOf } from "./gateway.js";

export interface ModelServer extends PrivateServer {
  /** Why this company was refused since then, or null if it was not. */
  refusedSince(companyId: CompanyId, since: number): "over-cap" | "paused" | null;
}

const MAX_OUTPUT_TOKENS = 16_000;
const TIMEOUT_MS = 5 * 60_000;
/** Pictures are sent as very long text but cost about this much. */
const IMAGE_TOKENS = 2_000;

/**
 * What a client may decide. Everything else is dropped, because some fields choose another model
 * or add services that cost extra.
 */
const ALLOWED = [
  "messages",
  "tool_choice",
  "temperature",
  "top_p",
  "stop",
  "seed",
  "response_format",
  "reasoning",
  "reasoning_effort",
] as const;

type Body = Record<string, unknown>;

export interface ModelServerOptions {
  budget: Budget;
  /** Asked for every request, because it depends on what the company has connected by then. */
  routeFor: (companyId: CompanyId) => Promise<ModelRoute>;
  /** Which run a request is for. Null when that is unclear. */
  runFor: (companyId: CompanyId) => Promise<string | null>;
  /** The company also pays. */
  clients: ServerClient[];
  port: number;
}

export async function startModelServer({
  budget,
  routeFor,
  runFor,
  clients,
  port,
}: ModelServerOptions): Promise<ModelServer> {
  const refused = new Map<CompanyId, { at: number; why: "over-cap" | "paused" }>();

  const server = await startPrivateServer({
    clients,
    port,
    async handle({ companyId }, request, response) {
      const route = await routeFor(companyId);
      if (request.method === "GET" && request.url === "/v1/models") {
        const model = { id: "nilobot", object: "model", context_length: route.contextTokens };
        return sendJson(response, 200, { object: "list", data: [model] });
      }
      if (request.method !== "POST" || request.url !== "/v1/chat/completions") {
        return sendError(response, 404, "Not found");
      }
      const asked = await readJson(request);
      if (!Array.isArray(asked?.["messages"])) return sendError(response, 400, "Invalid request");
      await complete(companyId, route, asked, response);
    },
  });

  async function complete(
    companyId: CompanyId,
    route: ModelRoute,
    asked: Body,
    response: ServerResponse,
  ) {
    const body = toUpstream(asked, route);
    const inputTokens = sizeOf(body);
    if (inputTokens + body.max_tokens > route.contextTokens) {
      const message = `This model's maximum context length is ${route.contextTokens} tokens`;
      return sendError(response, 400, message, "context_length_exceeded");
    }
    const charge = { companyId, key: `inference:${randomUUID()}` };
    const reservation = await budget.reserve({
      ...charge,
      purpose: "inference:hermes",
      runId: await runFor(companyId),
      maxMicros: priceOf(route, inputTokens, body.max_tokens),
    });
    if (reservation.status === "over-cap" || reservation.status === "paused") {
      const { status } = reservation;
      refused.set(companyId, { at: Date.now(), why: status });
      const message =
        status === "paused" ? "The owner paused NiloBot" : "The monthly spending limit is reached";
      return sendError(response, 402, message, status === "paused" ? "paused" : "over_cap");
    }

    const gone = new AbortController();
    response.on("close", () => gone.abort());
    let upstream: Response;
    try {
      // The address comes from our own configuration, and local models live on private addresses.
      // eslint-disable-next-line no-restricted-globals
      upstream = await fetch(`${route.baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(route.apiKey && { authorization: `Bearer ${route.apiKey}` }),
        },
        body: JSON.stringify(body),
        signal: AbortSignal.any([gone.signal, AbortSignal.timeout(TIMEOUT_MS)]),
        redirect: "error", // A redirect could carry the conversation somewhere else.
      });
    } catch (error) {
      const code = (error as { cause?: { code?: string } }).cause?.code;
      // Otherwise the reservation keeps counting, because the money may have been spent.
      if (code === "ECONNREFUSED" || code === "ENOTFOUND") await budget.release(charge);
      throw error;
    }
    if (!upstream.ok) {
      const text = await upstream.text();
      console.error(`The model refused a request: ${upstream.status} ${text.slice(0, 300)}`);
      if (!httpError(upstream.status, "").maybeCharged) await budget.release(charge);
      const wait = upstream.headers.get("retry-after");
      if (wait) response.setHeader("retry-after", wait);
      return sendError(response, upstream.status, "The model refused the request");
    }

    const usage = body.stream
      ? await passOnStream(upstream, response)
      : await passOnJson(upstream, response);
    if (!usage) return; // Unknown cost, so the reservation keeps counting.
    await budget.settle(
      charge,
      usage.cost == null
        ? priceOf(route, usage.prompt_tokens ?? 0, usage.completion_tokens ?? 0)
        : Math.ceil(usage.cost * 1_000_000),
    );
  }

  return {
    ...server,
    refusedSince(companyId, since) {
      const last = refused.get(companyId);
      return last && last.at >= since ? last.why : null;
    },
  };
}

function toUpstream(asked: Body, route: ModelRoute) {
  const kept = ALLOWED.filter(
    (field) =>
      asked[field] != null && !(field.startsWith("reasoning") && turnsOffReasoning(asked[field])),
  ).map((field) => [field, asked[field]]);
  // Only tools that the client runs itself. Some providers offer their own, for extra money.
  const tools = Array.isArray(asked["tools"])
    ? asked["tools"].filter((tool) => (tool as Body | null)?.["type"] === "function")
    : [];
  const wanted = Number(asked["max_completion_tokens"] ?? asked["max_tokens"]);
  const stream = asked["stream"] === true;
  return {
    ...(Object.fromEntries(kept) as Body),
    ...(tools.length > 0 ? { tools } : { tool_choice: undefined }),
    ...route.extraBody,
    model: route.model,
    max_tokens: wanted > 0 ? Math.min(Math.ceil(wanted), MAX_OUTPUT_TOKENS) : MAX_OUTPUT_TOKENS,
    stream,
    ...(stream && { stream_options: { include_usage: true } }),
  };
}

/** Some models refuse a request that turns their reasoning off, so leave the choice to them. */
function turnsOffReasoning(value: unknown): boolean {
  if (value === "none") return true;
  const { enabled, effort } = value as { enabled?: unknown; effort?: unknown };
  return enabled === false || effort === "none";
}

function sizeOf(body: unknown): number {
  let images = 0;
  const withoutImages = JSON.stringify(body, (_, value: unknown) => {
    if (typeof value !== "string" || !value.startsWith("data:")) return value;
    images += 1;
    return "";
  });
  return estimateTokens(JSON.parse(withoutImages)) + images * IMAGE_TOKENS;
}

/** Sends the reply on as it arrives, and picks out what it cost. */
async function passOnStream(upstream: Response, response: ServerResponse): Promise<Chunk["usage"]> {
  response.writeHead(200, {
    "content-type": upstream.headers.get("content-type") ?? "text/event-stream",
    "cache-control": "no-store",
  });
  async function* passOn() {
    for await (const bytes of (upstream.body ?? []) as AsyncIterable<Uint8Array>) {
      response.write(bytes);
      yield bytes;
    }
  }
  let usage: Chunk["usage"];
  for await (const chunk of eventsIn(passOn())) usage = chunk.usage ?? usage;
  response.end();
  return usage;
}

async function passOnJson(upstream: Response, response: ServerResponse): Promise<Chunk["usage"]> {
  const reply = (await upstream.json()) as Chunk;
  sendJson(response, 200, reply);
  return reply.usage;
}
