// Which company connected which vendor's app, and what may be done with it. The company always
// comes from our own code, never from a model or a web address.
import type { CompanyId } from "@nilobot/core";
import { NotConnectedError } from "../composio/linked-apps.js";
import type { Connections } from "../connections/connections.js";
import { ReconnectError } from "../google/oauth.js";
import { McpError, openMcpSession, type McpSession, type McpTool } from "../mcp.js";
import {
  isVendorApp,
  vendorApps,
  vendorConsentText,
  type VendorApp,
  type VendorAppName,
  type VendorRead,
} from "./apps.js";
import {
  renewVendorLogin,
  revokeVendorLogin,
  startVendorSignIn,
  type VendorLogin,
  type OwnClient,
  type VendorSignIn,
} from "./oauth.js";

/** Marks connections that go straight to the vendor. */
const HELD_BY = "vendor";
const TIMEOUT_MS = 30_000;
/** Renew a little early, so a login does not run out on the way. */
const EARLY_MS = 60_000;

/** What the vendor's server calls each of our inputs, or what is wrong. */
type Fit = { names: Map<string, string> } | { problem: string };

/** Compares a read with what the server says now, and allows for small differences in names. */
function fit({ tool, fixed = {}, inputs = [] }: VendorRead, tools: McpTool[]): Fit {
  const found = tools.find(({ name }) => name === tool);
  if (!found) return { problem: `there is no ${tool}` };
  const ours = [...Object.keys(fixed), ...inputs];
  const properties = found.inputSchema?.properties;
  if (!properties) return { names: new Map(ours.map((name) => [name, name])) };

  const theirs = Object.keys(properties);
  const plain = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
  const only = (list: string[]) => (list.length === 1 ? list[0] : undefined);
  const names = new Map<string, string>();
  for (const name of ours) {
    const same = theirs.find((other) => other === name);
    const alike = only(theirs.filter((other) => plain(other) === plain(name)));
    // Such as event_uri for uri. Never for a fixed value, which has to land exactly.
    const longer = only(theirs.filter((other) => plain(other).endsWith(plain(name))));
    const match = same ?? alike ?? (name in fixed ? undefined : longer);
    if (match === undefined || [...names.values()].includes(match)) {
      return { problem: `${tool} has no ${name}, only ${theirs.join(", ") || "nothing"}` };
    }
    names.set(name, match);
  }
  const used = new Set(names.values());
  const needed = (found.inputSchema?.required ?? []).filter((name) => !used.has(name));
  if (needed.length > 0) return { problem: `${tool} also needs ${needed.join(", ")}` };
  return { names };
}

export interface Disconnected {
  /** False when the vendor still has the login. */
  cancelled: boolean;
  /** Apps of the same vendor that would have stopped too, so the login was not cancelled there. */
  keptFor: VendorAppName[];
}

export interface VendorApps {
  /** Only call this after showing `vendorConsentText` and getting a yes. */
  start(app: VendorAppName, redirectUri: string): Promise<VendorSignIn>;
  save(companyId: CompanyId, app: VendorAppName, login: VendorLogin): Promise<void>;
  /** What no longer works because the vendor's server changed, in words for us. */
  problems(companyId: CompanyId, app: VendorAppName): Promise<string[]>;
  connected(companyId: CompanyId): Promise<VendorAppName[]>;
  execute(
    companyId: CompanyId,
    app: VendorAppName,
    read: string,
    inputs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  /** Whether the owner connected Gmail, agreed to drafts, and is still signed in. */
  canDraftEmail(companyId: CompanyId): Promise<boolean>;
  /** Puts a draft in the company's Gmail. Only for the policy gate, never as a tool for a model. */
  draftEmail(
    companyId: CompanyId,
    draft: { to: string; subject: string; body: string },
  ): Promise<{ id: string }>;
  /** Null when it was not connected. */
  disconnect(companyId: CompanyId, app: VendorAppName): Promise<Disconnected | null>;
}

export function createVendorApps(
  connections: Connections,
  {
    catalog = vendorApps,
    google = null,
  }: {
    catalog?: Record<VendorAppName, VendorApp>;
    /** Our own app at Google. Without it, Google apps cannot be used. */
    google?: OwnClient | null;
  } = {},
): VendorApps {
  const key = (companyId: CompanyId, app: VendorAppName) => ({ companyId, app, account: HELD_BY });
  const renewing = new Map<string, Promise<VendorLogin>>();
  /** What each server offers. Asked again after an error, in case it changed. */
  const offered = new Map<string, McpTool[]>();

  async function loginOf(companyId: CompanyId, app: VendorAppName): Promise<VendorLogin> {
    const secret = await connections.secret(key(companyId, app));
    if (!secret) throw new NotConnectedError(`${catalog[app].label} is not connected.`);
    return JSON.parse(secret) as VendorLogin;
  }

  /**
   * Several tools can need this at once, but a renewal usually works only one time. So they share
   * it. It ignores their signals: stopping halfway would lose the new login.
   */
  function renew(companyId: CompanyId, app: VendorAppName, used: string): Promise<VendorLogin> {
    const id = `${companyId} ${app}`;
    const running = renewing.get(id);
    if (running) return running;
    const work = (async () => {
      const current = await loginOf(companyId, app);
      if (current.accessToken !== used) return current; // Someone else just did it.
      const login = await renewVendorLogin(catalog[app], current, google);
      await connections.renew(key(companyId, app), JSON.stringify(login));
      return login;
    })().finally(() => renewing.delete(id));
    renewing.set(id, work);
    return work;
  }

  async function freshLogin(companyId: CompanyId, app: VendorAppName): Promise<VendorLogin> {
    const login = await loginOf(companyId, app);
    const isOld = login.expiresAt !== null && login.expiresAt - EARLY_MS < Date.now();
    return isOld ? renew(companyId, app, login.accessToken) : login;
  }

  const connected = async (companyId: CompanyId) => {
    const list = await connections.list(companyId);
    return list
      .filter(({ account }) => account === HELD_BY)
      .map(({ app }) => app)
      .filter(isVendorApp);
  };
  /** Whoever agreed to an older text did not agree to drafts. */
  const agreedToDrafts = async (companyId: CompanyId) =>
    (await connections.consent(key(companyId, "gmail"))) === vendorConsentText("gmail");

  async function withSession<T>(
    companyId: CompanyId,
    app: VendorAppName,
    signal: AbortSignal,
    use: (session: McpSession) => Promise<T>,
  ): Promise<T> {
    const { server } = catalog[app];
    const attempt = async ({ accessToken }: VendorLogin) =>
      use(await openMcpSession({ server, accessToken, signal }));

    const login = await freshLogin(companyId, app);
    try {
      return await attempt(login);
    } catch (error) {
      if (!(error instanceof McpError) || error.status !== 401) throw error;
      return attempt(await renew(companyId, app, login.accessToken));
    }
  }

  return {
    start: (app, redirectUri) => startVendorSignIn(catalog[app], redirectUri, google),
    save: (companyId, app, login) =>
      connections.save(key(companyId, app), JSON.stringify(login), vendorConsentText(app)),
    async problems(companyId, app) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const tools = await withSession(companyId, app, signal, (session) => session.tools());
      return Object.entries(catalog[app].reads).flatMap(([name, read]) => {
        const result = fit(read, tools);
        return "problem" in result ? [`${name}: ${result.problem}`] : [];
      });
    },
    connected,
    async execute(companyId, app, name, inputs, signal = AbortSignal.timeout(TIMEOUT_MS)) {
      const { label, reads } = catalog[app];
      const read = Object.hasOwn(reads, name) ? reads[name] : undefined;
      const extra = Object.keys(inputs).find((input) => !read?.inputs?.includes(input));
      if (!read || extra !== undefined) {
        throw new Error(`${name} is not allowed for ${label}${extra ? ` with ${extra}` : ""}`);
      }
      const id = `${companyId} ${app}`;
      return withSession(companyId, app, signal, async (session) => {
        const tools = offered.get(id) ?? (await session.tools());
        offered.set(id, tools);
        try {
          const result = fit(read, tools);
          if ("problem" in result) {
            console.error(`${label} changed: ${result.problem}`);
            throw new McpError(`${label} changed how "${name}" works, so it is not available.`);
          }
          const values = Object.entries({ ...inputs, ...read.fixed })
            .filter(([, value]) => value !== undefined)
            .map(([ours, value]) => [result.names.get(ours) ?? ours, value] as const);
          return await session.call(read.tool, Object.fromEntries(values));
        } catch (error) {
          offered.delete(id);
          throw error;
        }
      });
    },
    async canDraftEmail(companyId) {
      if (!(await agreedToDrafts(companyId))) return false;
      try {
        await freshLogin(companyId, "gmail");
        return true;
      } catch (error) {
        if (error instanceof ReconnectError || error instanceof NotConnectedError) return false;
        throw error;
      }
    },
    async draftEmail(companyId, { to, subject, body }) {
      if (!(await agreedToDrafts(companyId))) {
        throw new NotConnectedError("Gmail is not connected for writing drafts.");
      }
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const draft = await withSession(companyId, "gmail", signal, (session) =>
        session.call("create_draft", { to: [to], subject, body }),
      );
      const id = (draft as { id?: unknown } | null)?.id;
      if (typeof id !== "string" || !id) throw new Error("Gmail did not say which draft it made");
      return { id };
    },
    async disconnect(companyId, app) {
      const secret = await connections.secret(key(companyId, app));
      if (!secret) return null;
      const { issuer, isShared } = catalog[app].signIn;
      const keptFor = isShared
        ? (await connected(companyId)).filter(
            (other) => other !== app && catalog[other].signIn.issuer === issuer,
          )
        : [];
      const cancelled =
        keptFor.length === 0 &&
        (await revokeVendorLogin(catalog[app], JSON.parse(secret) as VendorLogin));
      // Forget it either way. The owner is told when the vendor still has it.
      await connections.remove(key(companyId, app));
      return { cancelled, keptFor };
    },
  };
}
