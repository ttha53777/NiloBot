// Which company connected which account, and what may be done with it. The company always comes
// from our own code, never from a model or a web address (ADR-0010).
import type { CompanyId } from "@nilobot/core";
import type { Connections } from "../connections/connections.js";
import {
  consentText,
  googleApps,
  isGoogleApp,
  switchedOnApps,
  type GoogleAppName,
} from "./apps.js";
import type { Composio } from "./client.js";

const CREATE_DRAFT = "GMAIL_CREATE_EMAIL_DRAFT";

/** Marks connections that Composio holds. */
const HELD_BY = "composio";

export class NotConnectedError extends Error {
  override name = "NotConnectedError";
}

export interface LinkedApps {
  /**
   * The page where the owner agrees. Only call this after showing `consentText` and getting a yes.
   */
  start(companyId: CompanyId, app: GoogleAppName): Promise<{ url: string; accountId: string }>;
  /**
   * False while the owner has not agreed yet. Only for our command line, where the person who
   * asked for the link is the one at this computer. A web app must use `confirm`.
   */
  finishOnThisComputer(
    companyId: CompanyId,
    app: GoogleAppName,
    accountId: string,
  ): Promise<boolean>;
  /**
   * For a web app. `companyId` must be that of the signed-in person on the page Composio sent
   * them back to. A link someone else opened is refused.
   */
  confirm(companyId: CompanyId, sessionUri: string): Promise<GoogleAppName>;
  connected(companyId: CompanyId): Promise<GoogleAppName[]>;
  execute(
    companyId: CompanyId,
    app: GoogleAppName,
    tool: string,
    args: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  /**
   * Puts a draft in the company's Gmail. Only for the policy gate, never as a tool for a model.
   * Fails with NotConnectedError if the owner never agreed to drafts.
   */
  draftEmail(
    companyId: CompanyId,
    draft: { to: string; subject: string; body: string },
  ): Promise<{ id: string }>;
  /** Whether the owner connected Gmail and agreed to drafts. */
  canDraftEmail(companyId: CompanyId): Promise<boolean>;
  /** False when the company had not connected it. */
  disconnect(companyId: CompanyId, app: GoogleAppName): Promise<boolean>;
}

export function createLinkedApps({
  composio,
  connections,
  authConfigs = {},
}: {
  composio: Composio;
  connections: Connections;
  /** Our own auth configs, for apps that Composio's Google sign-in does not cover. */
  authConfigs?: Partial<Record<GoogleAppName, string>>;
}): LinkedApps {
  const key = (companyId: CompanyId, app: GoogleAppName) => ({ companyId, app, account: HELD_BY });
  const accountOf = (companyId: CompanyId, app: GoogleAppName) =>
    connections.secret(key(companyId, app));
  const userId = (companyId: CompanyId) => companyId;

  /** Whoever connected before drafts existed agreed to reading only. */
  const canDraftEmail = async (companyId: CompanyId) =>
    (await connections.consent(key(companyId, "gmail"))) === consentText("gmail");

  async function save(companyId: CompanyId, app: GoogleAppName, accountId: string) {
    const before = await accountOf(companyId, app);
    await connections.save(key(companyId, app), accountId, consentText(app));
    // Connecting again replaces the old permission, so cancel it.
    if (before && before !== accountId) await composio.deleteAccount(before);
  }

  return {
    async start(companyId, app) {
      if (!switchedOnApps.includes(app)) {
        throw new Error(`${googleApps[app].label} cannot be connected yet.`);
      }
      const authConfig =
        authConfigs[app] ?? (await composio.managedAuthConfig(googleApps[app].toolkit));
      return composio.createLink(authConfig, userId(companyId));
    },
    async finishOnThisComputer(companyId, app, accountId) {
      const account = await composio.account(accountId);
      if (["FAILED", "EXPIRED", "REVOKED", "INACTIVE"].includes(account.status)) {
        throw new Error(`${googleApps[app].label} was not connected. Try again.`);
      }
      if (account.status !== "ACTIVE") return false;
      if (account.toolkit !== googleApps[app].toolkit) {
        throw new Error("That sign-in was for a different app");
      }
      await save(companyId, app, accountId);
      return true;
    },
    async confirm(companyId, sessionUri) {
      const { accountId, toolkit } = await composio.completeAuth(sessionUri, userId(companyId));
      const app = (Object.keys(googleApps) as GoogleAppName[]).find(
        (name) => googleApps[name].toolkit === toolkit,
      );
      if (!app) throw new Error(`We do not connect ${toolkit}`);
      await save(companyId, app, accountId);
      return app;
    },
    async connected(companyId) {
      const list = await connections.list(companyId);
      return list
        .filter(({ account }) => account === HELD_BY)
        .map(({ app }) => app)
        .filter(isGoogleApp);
    },
    async execute(companyId, app, tool, args, signal) {
      const { label, tools, version } = googleApps[app];
      if (!tools.includes(tool)) throw new Error(`${tool} is not allowed for ${label}`);
      const connectedAccountId = await accountOf(companyId, app);
      if (!connectedAccountId) throw new NotConnectedError(`${label} is not connected.`);
      return composio.execute(tool, {
        connectedAccountId,
        userId: userId(companyId),
        version,
        arguments: args,
        ...(signal && { signal }),
      });
    },
    canDraftEmail,
    async draftEmail(companyId, { to, subject, body }) {
      const connectedAccountId = await accountOf(companyId, "gmail");
      if (!connectedAccountId || !(await canDraftEmail(companyId))) {
        throw new NotConnectedError("Gmail is not connected for writing drafts.");
      }
      const answer = await composio.execute(CREATE_DRAFT, {
        connectedAccountId,
        userId: userId(companyId),
        version: googleApps.gmail.version,
        arguments: { recipient_email: to, subject, body, is_html: false },
      });
      const id = draftIdIn(answer);
      if (!id) throw new Error("Gmail did not say which draft it made");
      return { id };
    },
    async disconnect(companyId, app) {
      const accountId = await accountOf(companyId, app);
      if (!accountId) return false;
      // First at Composio: if that fails we keep the ID, so it can be tried again.
      await composio.deleteAccount(accountId);
      await connections.remove(key(companyId, app));
      return true;
    },
  };
}

/** Composio passes on Gmail's answer, for some versions inside `response_data`. */
function draftIdIn(answer: unknown): string | null {
  const data = answer as { id?: unknown; response_data?: { id?: unknown } } | null;
  const id = data?.id ?? data?.response_data?.id;
  return typeof id === "string" && id ? id : null;
}
