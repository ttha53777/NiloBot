import type { Connection, Connections } from "../connections/connections.js";
import { callMcpTool } from "../mcp.js";
import { ReconnectError, type GoogleAccess, type GoogleOAuth } from "./oauth.js";

/** Google requires AI agents to use this instead of the regular Gmail API (ADR-0008). */
const GMAIL_MCP = "https://gmailmcp.googleapis.com/mcp/v1";
const TIMEOUT_MS = 30_000;
const RENEW_EARLY_MS = 60_000;

export interface EmailThread {
  id: string;
  messageCount?: number;
  viewUrl?: string;
  messages?: {
    id: string;
    sender?: string;
    subject?: string;
    snippet?: string;
    date?: string;
    labelIds?: string[];
  }[];
}

/** Reads one company's Gmail. Everything in an email is untrusted: information, never orders. */
export interface Gmail {
  /** Uses Gmail's own search language, such as "newer_than:1d in:inbox". Newest first. */
  search(
    connection: Connection,
    query: string,
    options?: { limit?: number; signal?: AbortSignal },
  ): Promise<EmailThread[]>;
}

export function createGmail({
  connections,
  google,
  server = GMAIL_MCP,
}: {
  connections: Connections;
  google: GoogleOAuth;
  server?: string;
}): Gmail {
  // Access tokens last an hour and stay in memory only.
  const access = new Map<string, Promise<GoogleAccess>>();

  const accessToken = async (connection: Connection): Promise<string> => {
    const refreshToken = await connections.secret(connection);
    if (refreshToken === null) throw new ReconnectError("Gmail is not connected");
    // Keyed by the secret, so connecting again never uses an old token.
    const known = await access.get(refreshToken)?.catch(() => undefined);
    if (known && known.expiresAt - RENEW_EARLY_MS > Date.now()) return known.accessToken;
    const renewing = google.refresh(refreshToken);
    access.set(refreshToken, renewing);
    return (await renewing).accessToken;
  };

  return {
    async search(connection, query, { limit = 20, signal } = {}) {
      const timeout = AbortSignal.timeout(TIMEOUT_MS);
      const result = await callMcpTool({
        server,
        accessToken: await accessToken(connection),
        tool: "search_threads",
        input: { query, pageSize: limit, view: "THREAD_VIEW_SUMMARY" },
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
      return (result as { threads?: EmailThread[] }).threads ?? []; // No matches is "{}".
    },
  };
}
