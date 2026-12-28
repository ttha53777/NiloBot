// The part of Composio's REST API that we use (ADR-0010). Their SDK brings model vendor packages
// along, so this is our own.
// https://docs.composio.dev/reference/api-reference

const BASE = "https://backend.composio.dev/api/v3.1";
const TIMEOUT_MS = 30_000;

export class ComposioError extends Error {
  override name = "ComposioError";
  /** The HTTP status, or null when Composio answered but the tool failed. */
  readonly status: number | null;

  constructor(message: string, status: number | null = null) {
    super(message);
    this.status = status;
  }
}

export interface ComposioAccount {
  id: string;
  /** "ACTIVE" once the owner has agreed. */
  status: string;
  toolkit: string;
}

export interface ToolExecution {
  connectedAccountId: string;
  userId: string;
  version: string;
  arguments: Record<string, unknown>;
  signal?: AbortSignal;
}

export interface Composio {
  /** The auth config for Google's sign-in through Composio's own app, made when first needed. */
  managedAuthConfig(toolkit: string): Promise<string>;
  /** A page on which one user connects one account. Whoever opens it connects theirs. */
  createLink(authConfigId: string, userId: string): Promise<{ url: string; accountId: string }>;
  /**
   * Proves that the person who signed in is the user the link was made for. Composio refuses
   * anyone else. Needs "callback identity verification" turned on in the Composio project.
   */
  completeAuth(sessionUri: string, userId: string): Promise<{ accountId: string; toolkit: string }>;
  account(accountId: string): Promise<ComposioAccount>;
  /** Also cancels the permission at Google. Fine to repeat. */
  deleteAccount(accountId: string): Promise<void>;
  execute(tool: string, execution: ToolExecution): Promise<unknown>;
}

export function createComposio(apiKey: string, base = BASE): Composio {
  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    // eslint-disable-next-line no-restricted-globals -- The address is Composio's, not a visitor's.
    const response = await fetch(`${base}${path}`, {
      ...init,
      headers: { "x-api-key": apiKey, "content-type": "application/json" },
      signal: init.signal ?? AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error", // A redirect could carry the key somewhere else.
    });
    const body = (await response.json().catch(() => null)) as T | null;
    if (!response.ok || body === null) {
      const { error } = (body ?? {}) as { error?: { message?: string } };
      const reason = error?.message ?? `Composio answered ${response.status}`;
      throw new ComposioError(reason.slice(0, 500), response.status);
    }
    return body;
  }
  const post = <T>(path: string, body: unknown, signal?: AbortSignal) =>
    call<T>(path, { method: "POST", body: JSON.stringify(body), ...(signal && { signal }) });
  const id = (value: string) => encodeURIComponent(value);

  return {
    async managedAuthConfig(toolkit) {
      const query = new URLSearchParams({ toolkit_slug: toolkit, is_composio_managed: "true" });
      const { items } = await call<{ items: { id: string; status: string }[] }>(
        `/auth_configs?${query.toString()}`,
      );
      const known = items.find(({ status }) => status === "ENABLED");
      if (known) return known.id;
      const made = await post<{ auth_config: { id: string } }>("/auth_configs", {
        toolkit: { slug: toolkit },
        auth_config: { type: "use_composio_managed_auth" },
      });
      return made.auth_config.id;
    },
    async createLink(authConfigId, userId) {
      const link = await post<{ redirect_url: string; connected_account_id: string }>(
        "/connected_accounts/link",
        { auth_config_id: authConfigId, user_id: userId },
      );
      return { url: link.redirect_url, accountId: link.connected_account_id };
    },
    async completeAuth(sessionUri, userId) {
      const done = await post<{ connected_account_id: string; toolkit_slug: string }>(
        "/connected_accounts/complete_auth",
        { session_uri: sessionUri, user_id: userId },
      );
      return { accountId: done.connected_account_id, toolkit: done.toolkit_slug };
    },
    async account(accountId) {
      const found = await call<{ id: string; status: string; toolkit: { slug: string } }>(
        `/connected_accounts/${id(accountId)}`,
      );
      return { id: found.id, status: found.status, toolkit: found.toolkit.slug };
    },
    async deleteAccount(accountId) {
      try {
        await call(`/connected_accounts/${id(accountId)}?revoke_on_delete=true`, {
          method: "DELETE",
        });
      } catch (error) {
        if (!(error instanceof ComposioError) || error.status !== 404) throw error;
      }
    },
    async execute(tool, { connectedAccountId, userId, version, arguments: args, signal }) {
      const result = await post<{ successful: boolean; data: unknown; error: string | null }>(
        `/tools/execute/${id(tool)}`,
        { connected_account_id: connectedAccountId, user_id: userId, version, arguments: args },
        signal,
      );
      if (!result.successful) {
        throw new ComposioError((result.error ?? "The request failed").slice(0, 500));
      }
      return result.data;
    },
  };
}
