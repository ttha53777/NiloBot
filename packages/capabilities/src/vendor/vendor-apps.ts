// Which company connected which vendor's app, and what may be done with it. The company always
// comes from our own code, never from a model or a web address.
import type { CompanyId } from "@nilobot/core";
import { NotConnectedError } from "../composio/linked-apps.js";
import type { Connections } from "../connections/connections.js";
import { McpError, openMcpSession, type McpSession } from "../mcp.js";
import {
  isVendorApp,
  vendorApps,
  vendorConsentText,
  type VendorApp,
  type VendorAppName,
} from "./apps.js";
import {
  renewVendorLogin,
  revokeVendorLogin,
  startVendorSignIn,
  type VendorLogin,
  type VendorSignIn,
} from "./oauth.js";

/** Marks connections that go straight to the vendor. */
const HELD_BY = "vendor";
const TIMEOUT_MS = 30_000;
/** Renew a little early, so a login does not run out on the way. */
const EARLY_MS = 60_000;

export interface VendorApps {
  /** Only call this after showing `vendorConsentText` and getting a yes. */
  start(app: VendorAppName, redirectUri: string): Promise<VendorSignIn>;
  save(companyId: CompanyId, app: VendorAppName, login: VendorLogin): Promise<void>;
  /** The reads that the vendor's server no longer offers the way we wrote them down. */
  missing(companyId: CompanyId, app: VendorAppName): Promise<string[]>;
  connected(companyId: CompanyId): Promise<VendorAppName[]>;
  execute(
    companyId: CompanyId,
    app: VendorAppName,
    read: string,
    inputs: Record<string, unknown>,
    signal?: AbortSignal,
  ): Promise<unknown>;
  /** Null when it was not connected. `cancelled` is false when the vendor still has the login. */
  disconnect(companyId: CompanyId, app: VendorAppName): Promise<{ cancelled: boolean } | null>;
}

export function createVendorApps(
  connections: Connections,
  catalog: Record<VendorAppName, VendorApp> = vendorApps,
): VendorApps {
  const key = (companyId: CompanyId, app: VendorAppName) => ({ companyId, app, account: HELD_BY });
  const renewing = new Map<string, Promise<VendorLogin>>();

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
      const login = await renewVendorLogin(catalog[app], current);
      await connections.renew(key(companyId, app), JSON.stringify(login));
      return login;
    })().finally(() => renewing.delete(id));
    renewing.set(id, work);
    return work;
  }

  async function withSession<T>(
    companyId: CompanyId,
    app: VendorAppName,
    signal: AbortSignal,
    use: (session: McpSession) => Promise<T>,
  ): Promise<T> {
    const { server } = catalog[app];
    const attempt = async ({ accessToken }: VendorLogin) =>
      use(await openMcpSession({ server, accessToken, signal }));

    let login = await loginOf(companyId, app);
    if (login.expiresAt !== null && login.expiresAt - EARLY_MS < Date.now()) {
      login = await renew(companyId, app, login.accessToken);
    }
    try {
      return await attempt(login);
    } catch (error) {
      if (!(error instanceof McpError) || error.status !== 401) throw error;
      return attempt(await renew(companyId, app, login.accessToken));
    }
  }

  return {
    start: (app, redirectUri) => startVendorSignIn(catalog[app], redirectUri),
    save: (companyId, app, login) =>
      connections.save(key(companyId, app), JSON.stringify(login), vendorConsentText(app)),
    async missing(companyId, app) {
      const signal = AbortSignal.timeout(TIMEOUT_MS);
      const tools = await withSession(companyId, app, signal, (session) => session.tools());
      return Object.entries(catalog[app].reads)
        .filter(([, { tool, fixed = {}, inputs = [] }]) => {
          const found = tools.find(({ name }) => name === tool);
          const takes = found?.inputSchema?.properties ?? {};
          return !found || [...Object.keys(fixed), ...inputs].some((name) => !(name in takes));
        })
        .map(([name]) => name);
    },
    async connected(companyId) {
      const list = await connections.list(companyId);
      return list
        .filter(({ account }) => account === HELD_BY)
        .map(({ app }) => app)
        .filter(isVendorApp);
    },
    async execute(companyId, app, name, inputs, signal = AbortSignal.timeout(TIMEOUT_MS)) {
      const { label, reads } = catalog[app];
      const read = Object.hasOwn(reads, name) ? reads[name] : undefined;
      const extra = Object.keys(inputs).find((input) => !read?.inputs?.includes(input));
      if (!read || extra !== undefined) {
        throw new Error(`${name} is not allowed for ${label}${extra ? ` with ${extra}` : ""}`);
      }
      return withSession(companyId, app, signal, (session) =>
        session.call(read.tool, { ...inputs, ...read.fixed }),
      );
    },
    async disconnect(companyId, app) {
      const secret = await connections.secret(key(companyId, app));
      if (!secret) return null;
      const cancelled = await revokeVendorLogin(catalog[app], JSON.parse(secret) as VendorLogin);
      // Forget it either way. The owner is told when the vendor still has it.
      await connections.remove(key(companyId, app));
      return { cancelled };
    },
  };
}
