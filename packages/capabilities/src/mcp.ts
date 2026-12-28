// Calls tools on MCP servers over HTTP. We need one kind of request, so this replaces the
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

export interface McpCall {
  /** Must come from our own code, because it receives the access token. */
  server: string;
  accessToken: string;
  tool: string;
  input: Record<string, unknown>;
  signal: AbortSignal;
}

interface RpcAnswer {
  id?: unknown;
  error?: { message?: string };
  result?: {
    isError?: boolean;
    structuredContent?: unknown;
    content?: { type: string; text?: string }[];
  };
}

const ID = 1;

/** Returns the tool's result: an object when the server sends one, otherwise text. */
export async function callMcpTool(call: McpCall): Promise<unknown> {
  // eslint-disable-next-line no-restricted-globals -- The address is ours, not a visitor's.
  const response = await fetch(call.server, {
    method: "POST",
    headers: {
      authorization: `Bearer ${call.accessToken}`,
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: ID,
      method: "tools/call",
      params: { name: call.tool, arguments: call.input },
    }),
    signal: call.signal,
    redirect: "error", // A redirect could carry the token somewhere else.
  });
  const body = await response.text();
  const answer = findAnswer(body, response.headers.get("content-type") ?? "");
  const text = (answer?.result?.content ?? []).map((part) => part.text ?? "").join("\n");

  if (!response.ok || !answer || answer.error || answer.result?.isError) {
    const reason = answer?.error?.message ?? (text || "The server did not answer as expected");
    throw new McpError(reason.slice(0, 500), response.ok ? null : response.status);
  }
  if (answer.result?.structuredContent !== undefined) return answer.result.structuredContent;
  return parse(text) ?? text;
}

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
