// The tools that NiloBot gives to Hermes, as an MCP server (ADR-0012). We need only a few kinds of
// request, so this replaces the official library and the web server it brings along.
import { randomUUID } from "node:crypto";
import type { ServerResponse } from "node:http";
import {
  readJson,
  sendError,
  sendJson,
  startPrivateServer,
  type PrivateServer,
  type ServerClient,
} from "@nilobot/core/private-server";
import type { CompanyId } from "@nilobot/core";
import type { Toolbox } from "../tools/tool.js";

const PROTOCOLS = ["2025-11-25", "2025-06-18", "2025-03-26"];
const INVALID_REQUEST = -32600;
const UNKNOWN_METHOD = -32601;
const INVALID_PARAMS = -32602;

export function startToolServer({
  toolbox,
  clients,
  port,
}: {
  toolbox: Toolbox;
  clients: ServerClient[];
  port: number;
}): Promise<PrivateServer> {
  return startPrivateServer({
    clients,
    port,
    async handle({ companyId }, request, response) {
      if (request.url !== "/mcp") return sendError(response, 404, "Not found");
      // Allowed by MCP: we never send anything by ourselves, and keep no sessions.
      if (request.method !== "POST") return sendError(response, 405, "Use POST");
      const message = await readJson(request);
      const { id, method, params } = message ?? {};
      if (typeof method !== "string") {
        const error = { code: INVALID_REQUEST, message: "Invalid request" };
        return sendJson(response, 400, { jsonrpc: "2.0", id: null, error });
      }
      if (id === undefined) return void response.writeHead(202).end(); // Only a notification.
      const answer = await reply(companyId, method, params ?? {}, response);
      if (!response.destroyed) sendJson(response, 200, { jsonrpc: "2.0", id, ...answer });
    },
  });

  async function reply(
    companyId: CompanyId,
    method: string,
    params: Params,
    response: ServerResponse,
  ): Promise<{ result: unknown } | { error: { code: number; message: string } }> {
    const situation = { companyId, history: [] };
    switch (method) {
      case "initialize": {
        const asked = params.protocolVersion ?? "";
        const protocolVersion = PROTOCOLS.includes(asked) ? asked : PROTOCOLS[0];
        const serverInfo = { name: "NiloBot", version: "1" };
        return { result: { protocolVersion, capabilities: { tools: {} }, serverInfo } };
      }
      case "ping":
        return { result: {} };
      case "tools/list": {
        const specs = await toolbox.specs(situation);
        const tools = specs.map(({ name, description, parameters }) => {
          return { name, description, inputSchema: parameters };
        });
        return { result: { tools } };
      }
      case "tools/call": {
        const { name = "", arguments: input = {} } = params;
        if (!(await toolbox.offers(name, situation))) {
          return { error: { code: INVALID_PARAMS, message: `There is no tool called ${name}` } };
        }
        const gone = new AbortController();
        response.on("close", () => gone.abort());
        const call = { id: randomUUID(), name, arguments: JSON.stringify(input) };
        const context = { companyId, idempotencyKey: call.id, signal: gone.signal };
        const text = await toolbox.call(call, context);
        return {
          result: { content: [{ type: "text", text }], isError: text.startsWith("Error:") },
        };
      }
      default:
        return { error: { code: UNKNOWN_METHOD, message: "Unknown method" } };
    }
  }
}

interface Params {
  protocolVersion?: string;
  name?: string;
  arguments?: unknown;
}
