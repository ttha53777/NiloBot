// A small JSON server for our own containers. Everyone who calls has a key, and the key says which
// company they work for. Not exported from the index, because the web app cannot run it.
import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { CompanyId } from "./index.js";

export interface ServerClient {
  companyId: CompanyId;
  key: string;
}

export interface PrivateServer {
  stop(): Promise<void>;
}

const MAX_BODY_BYTES = 20_000_000;

export async function startPrivateServer({
  clients,
  port,
  host = "127.0.0.1",
  handle,
}: {
  clients: ServerClient[];
  port: number;
  host?: string;
  handle: (
    client: ServerClient,
    request: IncomingMessage,
    response: ServerResponse,
  ) => Promise<void>;
}): Promise<PrivateServer> {
  if (clients.some(({ key }) => key.length < 32)) throw new Error("A key is too short");
  const server = createServer((request, response) => {
    const client = findClient(clients, request.headers.authorization);
    if (!client) return sendError(response, 401, "Unknown key");
    handle(client, request, response).catch((error: unknown) => {
      console.error(`${request.url} failed:`, error);
      if (response.headersSent) response.destroy();
      else sendError(response, 502, "This failed unexpectedly");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  return {
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}

/** Compares in constant time, so the key cannot be guessed piece by piece. */
function findClient(clients: ServerClient[], header = ""): ServerClient | undefined {
  const digest = (text: string) => createHash("sha256").update(text).digest();
  const given = digest(header);
  return clients.find(({ key }) => timingSafeEqual(given, digest(`Bearer ${key}`)));
}

/** Null for anything that is not a JSON object of a reasonable size. */
export async function readJson(request: IncomingMessage): Promise<Record<string, unknown> | null> {
  const parts: Buffer[] = [];
  let size = 0;
  for await (const part of request as AsyncIterable<Buffer>) {
    size += part.length;
    if (size > MAX_BODY_BYTES) return null;
    parts.push(part);
  }
  try {
    const body: unknown = JSON.parse(Buffer.concat(parts).toString("utf8"));
    return typeof body === "object" ? (body as Record<string, unknown> | null) : null;
  } catch {
    return null;
  }
}

export function sendJson(response: ServerResponse, status: number, body: unknown): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

export function sendError(
  response: ServerResponse,
  status: number,
  message: string,
  code?: string,
): void {
  sendJson(response, status, { error: { message, code: code ?? status } });
}
