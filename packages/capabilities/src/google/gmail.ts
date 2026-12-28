// Reads Gmail through the regular Gmail API (ADR-0009). Search and the handling of rate limits are
// adapted from OpenConnector v1.9.4 (Apache License 2.0), src/providers/gmail/executors.ts:
// https://github.com/oomol-lab/open-connector
// Changed for NiloBot: only reading, with our own sign-in and saved logins.
// See licenses/open-connector-LICENSE.txt.
import { setTimeout as sleep } from "node:timers/promises";
import type { Connection, Connections } from "../connections/connections.js";
import {
  readEmail,
  summarizeEmail,
  type Email,
  type EmailSummary,
  type GmailMessageResource,
} from "./gmail-message.js";
import { ReconnectError, type GoogleAccess, type GoogleOAuth } from "./oauth.js";

const GMAIL_API = "https://gmail.googleapis.com/gmail/v1";
const TIMEOUT_MS = 30_000;
const RENEW_EARLY_MS = 60_000;
const AT_ONCE = 10;
const MAX_ATTEMPTS = 5;
const BACKOFF_MS = 1_000;

export interface EmailThread<Message = EmailSummary> {
  id: string;
  /** Opens the conversation in the owner's own Gmail. */
  viewUrl: string;
  /** Oldest first. */
  messages: Message[];
}

interface Options {
  signal?: AbortSignal;
}

/** Reads one company's Gmail. Everything in an email is untrusted: information, never orders. */
export interface Gmail {
  /** Uses Gmail's own search language, such as "newer_than:1d in:inbox". Newest first. */
  search(
    connection: Connection,
    query: string,
    options?: Options & { limit?: number },
  ): Promise<EmailThread[]>;
  /** A whole conversation, with the full text of every email. */
  read(connection: Connection, threadId: string, options?: Options): Promise<EmailThread<Email>>;
}

export class GmailError extends Error {
  override name = "GmailError";
  readonly status: number;
  /** Set when Gmail asks to slow down, which passes. Zero when it does not say how long. */
  readonly retryAfterMs: number | null;

  constructor(message: string, status: number, retryAfterMs: number | null = null) {
    super(message);
    this.status = status;
    this.retryAfterMs = retryAfterMs;
  }
}

interface ThreadResource {
  id: string;
  messages?: GmailMessageResource[];
}

export function createGmail({
  connections,
  google,
  api = GMAIL_API,
}: {
  connections: Connections;
  google: GoogleOAuth;
  api?: string;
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

  /** Only ever GET, so nothing here can change the inbox. */
  const get = async <T>(
    path: string,
    query: [string, string][],
    token: string,
    signal: AbortSignal,
  ): Promise<T> => {
    for (let attempt = 1; ; attempt++) {
      // eslint-disable-next-line no-restricted-globals -- The address is Google's, not a visitor's.
      const response = await fetch(
        `${api}/users/me/${path}?${new URLSearchParams(query).toString()}`,
        {
          headers: { authorization: `Bearer ${token}` },
          signal,
          redirect: "error", // A redirect could carry the token somewhere else.
        },
      );
      if (response.ok) return (await response.json()) as T;
      const error = await gmailError(response);
      if (error.retryAfterMs === null || attempt === MAX_ATTEMPTS) throw error;
      const backoff = BACKOFF_MS * 2 ** (attempt - 1) * (1 + Math.random() / 2);
      await sleep(error.retryAfterMs || backoff, undefined, { signal });
    }
  };

  const withTimeout = (signal?: AbortSignal) => {
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    return signal ? AbortSignal.any([signal, timeout]) : timeout;
  };

  const viewUrl = ({ account }: Connection, id: string) =>
    `https://mail.google.com/mail/?authuser=${encodeURIComponent(account)}#all/${id}`;

  return {
    async search(connection, query, options = {}) {
      const signal = withTimeout(options.signal);
      const token = await accessToken(connection);
      const { threads = [] } = await get<{ threads?: { id: string }[] }>(
        "threads",
        [
          ["q", query],
          ["maxResults", String(options.limit ?? 20)],
        ],
        token,
        signal,
      );
      // The search itself returns little more than IDs.
      const found: EmailThread[] = [];
      for (let start = 0; start < threads.length; start += AT_ONCE) {
        const batch = threads.slice(start, start + AT_ONCE).map(async ({ id }) => {
          const { messages = [] } = await get<ThreadResource>(
            `threads/${id}`,
            [
              ["format", "metadata"],
              ...["From", "To", "Subject", "Date"].map((h): [string, string] => [
                "metadataHeaders",
                h,
              ]),
            ],
            token,
            signal,
          );
          return { id, viewUrl: viewUrl(connection, id), messages: messages.map(summarizeEmail) };
        });
        found.push(...(await Promise.all(batch)));
      }
      return found;
    },

    async read(connection, threadId, options = {}) {
      // It may come from a model, so it must not reach any other part of the API.
      if (!/^[\w-]+$/.test(threadId)) throw new GmailError("Not a conversation ID", 400);
      const { messages = [] } = await get<ThreadResource>(
        `threads/${threadId}`,
        [["format", "full"]],
        await accessToken(connection),
        withTimeout(options.signal),
      );
      return {
        id: threadId,
        viewUrl: viewUrl(connection, threadId),
        messages: messages.map(readEmail),
      };
    },
  };
}

/** Gmail reports "slow down" as 429 or 403. A used-up daily quota is also 403, but does not pass. */
async function gmailError(response: Response): Promise<GmailError> {
  const { error } = (await response.json().catch(() => ({}))) as {
    error?: { message?: string; errors?: { reason?: string }[] };
  };
  const reasons = (error?.errors ?? []).map(({ reason }) => reason ?? "");
  const usedUp = reasons.some((r) => ["dailyLimitExceeded", "quotaExceeded"].includes(r));
  const tooFast =
    response.status === 429 ||
    reasons.some((r) => ["rateLimitExceeded", "userRateLimitExceeded"].includes(r));
  const seconds = Number(response.headers.get("retry-after"));
  return new GmailError(
    error?.message ?? `Gmail answered ${response.status}`,
    response.status,
    tooFast && !usedUp ? (seconds > 0 ? seconds * 1000 : 0) : null,
  );
}
