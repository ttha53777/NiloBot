// Calls tools on MCP servers over HTTP. We need only a few kinds of request, so this replaces the
// official library and the web servers it brings along.

export class McpError extends Error {
  override name = "McpError";
  /** The HTTP status, or null when the server answered but the tool failed. */
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

interface McpServer {
  /** Must come from our own code, because it receives the access token. */
  server: string;
  accessToken: string;
  signal: AbortSignal;
}

export interface McpCall extends McpServer {
  tool: string;
  input: Record<string, unknown>;
}

export interface McpTool {
  name: string;
  inputSchema?: { properties?: Record<string, unknown>; required?: string[] };
}

export interface McpSession {
  call(tool: string, input: Record<string, unknown>): Promise<unknown>;
  tools(): Promise<McpTool[]>;
}

interface RpcAnswer {
  id?: unknown;
  error?: { message?: string };
  result?: {
    isError?: boolean;
    structuredContent?: unknown;
    content?: { type: string; text?: string }[];
    protocolVersion?: string;
    tools?: McpTool[];
    nextCursor?: string;
  };
}

const ID = 1;
const PROTOCOL = "2025-06-18";
const MAX_PAGES = 20;

/** Calls one tool on a server that needs no session. */
export async function callMcpTool({ tool, input, ...server }: McpCall): Promise<unknown> {
  return callTool(server, tool, input);
}

/** Introduces us first, which most servers insist on. */
export async function openMcpSession(server: McpServer): Promise<McpSession> {
  const { result, sessionId } = await request(server, "initialize", {
    protocolVersion: PROTOCOL,
    capabilities: {},
    clientInfo: { name: "NiloBot", version: "1" },
  });
  const headers: Record<string, string> = {
    "mcp-protocol-version": result.protocolVersion ?? PROTOCOL,
    ...(sessionId && { "mcp-session-id": sessionId }),
  };
  const response = await post(server, { method: "notifications/initialized" }, headers);
  await response.body?.cancel();
  if (!response.ok) throw new McpError("The server refused the session", response.status);

  return {
    call: (tool, input) => callTool(server, tool, input, headers),
    async tools() {
      const tools: McpTool[] = [];
      let cursor: string | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const answer = await request(server, "tools/list", cursor ? { cursor } : {}, headers);
        tools.push(...(answer.result.tools ?? []));
        cursor = answer.result.nextCursor;
        if (!cursor) break;
      }
      return tools;
    },
  };
}

/** Returns the tool's result: an object when the server sends one, otherwise text. */
async function callTool(
  server: McpServer,
  name: string,
  input: Record<string, unknown>,
  headers?: Record<string, string>,
): Promise<unknown> {
  const { result } = await request(server, "tools/call", { name, arguments: input }, headers);
  if (result.structuredContent !== undefined) return result.structuredContent;
  const text = textOf(result);
  return parse(text) ?? text;
}

function post(server: McpServer, message: object, headers: Record<string, string> = {}) {
  // eslint-disable-next-line no-restricted-globals -- The address is ours, not a visitor's.
  return fetch(server.server, {
    method: "POST",
    headers: {
      ...headers,
      authorization: `Bearer ${server.accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({ jsonrpc: "2.0", ...message }),
    signal: server.signal,
    redirect: "error", // A redirect could carry the token somewhere else.
  });
}

async function request(
  server: McpServer,
  method: string,
  params: object,
  headers?: Record<string, string>,
) {
  const response = await post(server, { id: ID, method, params }, headers);
  const body = await response.text();
  const answer = findAnswer(body, response.headers.get("content-type") ?? "");
  const result = answer?.result;
  if (!response.ok || !result || answer.error || result.isError) {
    const text = result ? textOf(result) : "";
    const reason = answer?.error?.message ?? (text || "The server did not answer as expected");
    throw new McpError(reason.slice(0, 500), response.ok ? null : response.status);
  }
  return { result, sessionId: response.headers.get("mcp-session-id") };
}

const textOf = (result: NonNullable<RpcAnswer["result"]>) =>
  (result.content ?? []).map((part) => part.text ?? "").join("\n");

/** The answer may come as plain JSON or as one of several events. */
function findAnswer(body: string, contentType: string): RpcAnswer | undefined {
  if (!/event-stream/i.test(contentType)) return parse(body) as RpcAnswer | undefined;
  const events = body.split(/\r?\n\r?\n/).map((event) =>
    event
      .split(/\r?\n/)
      .flatMap((line) => /^data: ?(.*)$/.exec(line)?.[1] ?? [])
      .join("\n"),
  );
  return events.map((data) => parse(data) as RpcAnswer | undefined).find((e) => e?.id === ID);
}

function parse(text: string): unknown {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === "object" ? value : undefined;
  } catch {
    return undefined;
  }
}
