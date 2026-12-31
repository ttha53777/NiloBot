import { createHash, randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { CompanyId } from "@nilobot/core";
import { companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { NotConnectedError } from "../composio/linked-apps.js";
import { createConnections, type Connections } from "../connections/connections.js";
import { createVault } from "../connections/vault.js";
import { ReconnectError } from "../google/oauth.js";
import { vendorAppNames, vendorApps, vendorConsentText, type VendorApp } from "./apps.js";
import { createVendorApps, type VendorApps } from "./vendor-apps.js";

const HERE = "http://127.0.0.1:1234/connected";
let database: TestDatabase;
let server: Server;
let address: string;
let connections: Connections;
let apps: VendorApps;

// Stands in for a vendor. Like the real ones it wants a session, and a refresh token works once.
let vendor: {
  challenge: string;
  valid: string;
  refresh: string;
  renewals: number;
  revoked: string[];
  calls: { name: string; arguments: Record<string, unknown> }[];
  tools: object[];
  canRevoke: boolean;
  /** What Google says it allowed. */
  granted?: string;
  /** What came with the last request for a login. */
  form?: URLSearchParams;
  /** What the next tool call answers instead of a plain "ok". */
  answer?: { status: number; result?: object };
};

beforeAll(async () => {
  database = await createTestDatabase();
  connections = createConnections(database.db, createVault(randomBytes(32).toString("base64")));
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      const send = (status: number, value?: unknown, headers: Record<string, string> = {}) => {
        response.writeHead(status, { "content-type": "application/json", ...headers });
        response.end(value === undefined ? "" : JSON.stringify(value));
      };
      const tokens = () => {
        vendor.valid = `access-${randomBytes(4).toString("hex")}`;
        vendor.refresh = `refresh-${randomBytes(4).toString("hex")}`;
        send(200, {
          access_token: vendor.valid,
          refresh_token: vendor.refresh,
          expires_in: 3600,
          scope: vendor.granted,
        });
      };
      if (request.url === "/register") return send(201, { client_id: "client" });
      if (request.url === "/revoke") {
        if (vendor.canRevoke) vendor.revoked.push(new URLSearchParams(body).get("token") ?? "");
        return send(vendor.canRevoke ? 200 : 500);
      }
      if (request.url === "/token") {
        const form = new URLSearchParams(body);
        vendor.form = form;
        if (form.get("grant_type") === "refresh_token") {
          vendor.renewals++;
          const known = form.get("refresh_token") === vendor.refresh;
          return known ? tokens() : send(400, { error: "invalid_grant" });
        }
        const proof = createHash("sha256").update(form.get("code_verifier") ?? "");
        const proven = proof.digest("base64url") === vendor.challenge;
        return proven ? tokens() : send(400, { error: "invalid_grant" });
      }

      if (request.headers.authorization !== `Bearer ${vendor.valid}`) return send(401);
      const { id, method, params } = JSON.parse(body) as {
        id?: number;
        method: string;
        params: (typeof vendor.calls)[number];
      };
      if (method === "initialize") {
        const result = { protocolVersion: "2025-06-18", capabilities: {} };
        return send(200, { jsonrpc: "2.0", id, result }, { "mcp-session-id": "session" });
      }
      if (request.headers["mcp-session-id"] !== "session") return send(400);
      if (method === "notifications/initialized") return send(202);
      if (method === "tools/list") return send(200, { id, result: { tools: vendor.tools } });
      vendor.calls.push(params);
      if (vendor.answer) return send(vendor.answer.status, { id, result: vendor.answer.result });
      send(200, { id, result: { content: [{ type: "text", text: '{"ok":true}' }] } });
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(async () => {
  server.close();
  await database.close();
});
beforeEach(() => {
  vendor = {
    challenge: "",
    valid: "",
    refresh: "",
    renewals: 0,
    revoked: [],
    calls: [],
    tools: [tool("execute", "name", "input", "wpcom_site")],
    canRevoke: true,
  };
  const wordpress: VendorApp = {
    ...vendorApps.wordpress,
    server: `${address}/mcp`,
    signIn: testSignIn(),
  };
  apps = createVendorApps(connections, { catalog: { ...vendorApps, wordpress } });
});

const testSignIn = () => ({
  issuer: address,
  register: `${address}/register`,
  authorize: `${address}/authorize`,
  token: `${address}/token`,
  revoke: `${address}/revoke`,
  scope: "posts",
});
const tool = (name: string, ...inputs: string[]) => ({
  name,
  inputSchema: { properties: Object.fromEntries(inputs.map((input) => [input, {}])) },
});

async function addCompany(): Promise<CompanyId> {
  const [row] = await database.admin.insert(companies).values({ name: "Test" }).returning();
  return row!.id;
}

async function signIn(values: Record<string, string> = {}) {
  const started = await apps.start("wordpress", HERE);
  const query = new URL(started.url).searchParams;
  vendor.challenge = query.get("code_challenge") ?? "";
  const answer = { state: query.get("state") ?? "", code: "code", ...values };
  return started.finish(new URL(`${HERE}?${new URLSearchParams(answer).toString()}`));
}

async function connected() {
  const companyId = await addCompany();
  await apps.save(companyId, "wordpress", await signIn());
  return companyId;
}
const read = (companyId: CompanyId) => apps.execute(companyId, "wordpress", "posts", {});

test("signs in, keeps the login for one company only, and reads", async () => {
  const mine = await connected();
  const theirs = await addCompany();
  expect(await apps.connected(mine)).toEqual(["wordpress"]);
  expect(await apps.connected(theirs)).toEqual([]);
  expect(await read(mine)).toEqual({ ok: true });
  await expect(read(theirs)).rejects.toThrow(NotConnectedError);
});

test("refuses an answer that is not for this sign-in or not from this vendor", async () => {
  await expect(signIn({ state: "other" })).rejects.toThrow("not for this sign-in");
  await expect(signIn({ iss: "https://else.example" })).rejects.toThrow("someone else");
  await expect(signIn({ iss: address })).resolves.toMatchObject({ clientId: "client" });
});

test("a caller can neither pick another operation nor change a fixed one", async () => {
  const companyId = await connected();
  const execute = (name: string, inputs: Record<string, unknown>) =>
    apps.execute(companyId, "wordpress", name, inputs);
  await expect(execute("delete_post", {})).rejects.toThrow("not allowed");
  await expect(execute("constructor", {})).rejects.toThrow("not allowed");
  await expect(execute("posts", { name: "wpcom/site-delete" })).rejects.toThrow("not allowed");
  expect(vendor.calls).toEqual([]);

  await execute("posts", { wpcom_site: "a.com" });
  expect(vendor.calls).toEqual([
    {
      name: "execute",
      arguments: { name: "wpcom-mcp/posts-list", input: {}, wpcom_site: "a.com" },
    },
  ]);
});

test("renews a refused login once for everyone who needs it, and keeps the new one", async () => {
  const companyId = await connected();
  vendor.valid = "changed";
  await Promise.all([read(companyId), read(companyId), read(companyId)]);
  expect(vendor.renewals).toBe(1);

  apps = createVendorApps(connections, {
    catalog: {
      ...vendorApps,
      wordpress: { ...vendorApps.wordpress, server: `${address}/mcp` },
    },
  });
  await read(companyId);
  expect(vendor.renewals).toBe(1);
});

test("renews before a login runs out, and says when the owner has to sign in again", async () => {
  const companyId = await addCompany();
  await apps.save(companyId, "wordpress", { ...(await signIn()), expiresAt: Date.now() });
  await read(companyId);
  expect(vendor.renewals).toBe(1);
  vendor.valid = "changed";
  vendor.refresh = "changed";
  await expect(read(companyId)).rejects.toThrow(ReconnectError);
});

/** Calendly, whose input names we could not look up beforehand. */
async function calendly(...tools: object[]) {
  vendor.tools = tools;
  const signedIn = vendorApps.calendly;
  apps = createVendorApps(connections, {
    catalog: {
      ...vendorApps,
      wordpress: { ...vendorApps.wordpress, signIn: testSignIn() },
      calendly: { ...signedIn, server: `${address}/mcp` },
    },
  });
  const companyId = await addCompany();
  await apps.save(companyId, "calendly", await signIn());
  return companyId;
}

test("uses the vendor's own names when they differ a little", async () => {
  const companyId = await calendly(
    tool("users-get_current_user"),
    tool("meetings-list_event_invitees", "event_uri", "email"),
    tool(
      "meetings-list_events",
      ...["user", "status", "count", "minStartTime", "maxStartTime", "pageToken"],
    ),
  );
  expect(await apps.problems(companyId, "calendly")).toEqual([]);
  await apps.execute(companyId, "calendly", "guests", { uri: "abc" });
  const inputs = { user: "me", min_start_time: "a", max_start_time: "b", page_token: undefined };
  await apps.execute(companyId, "calendly", "bookings", inputs);
  expect(vendor.calls.map((call) => call.arguments)).toEqual([
    { event_uri: "abc" },
    { user: "me", status: "active", count: 15, minStartTime: "a", maxStartTime: "b" },
  ]);
});

test("sends nothing when the vendor really changed, and notices when it is back", async () => {
  const log = vi.spyOn(console, "error").mockReturnValue();
  const needy = tool("users-get_current_user", "plan");
  const companyId = await calendly(
    { ...needy, inputSchema: { ...needy.inputSchema, required: ["plan"] } },
    tool("meetings-list_event_invitees", "invitee_uri", "event_uri"),
  );
  expect(await apps.problems(companyId, "calendly")).toEqual([
    "account: users-get_current_user also needs plan",
    "bookings: there is no meetings-list_events",
    "guests: meetings-list_event_invitees has no uri, only invitee_uri, event_uri",
  ]);
  const guests = () => apps.execute(companyId, "calendly", "guests", { uri: "abc" });
  await expect(guests()).rejects.toThrow("Calendly changed");
  expect(vendor.calls).toEqual([]);

  vendor.tools = [tool("meetings-list_event_invitees", "uri")];
  await expect(guests()).resolves.toEqual({ ok: true });
  log.mockRestore();
});

test("never puts a fixed value under another name", async () => {
  const log = vi.spyOn(console, "error").mockReturnValue();
  const companyId = await connected();
  vendor.tools = [tool("execute", "display_name", "input", "wpcom_site")];
  await expect(read(companyId)).rejects.toThrow("changed");
  expect(vendor.calls).toEqual([]);
  log.mockRestore();
});

test("disconnecting cancels the login, and forgets it even if that fails", async () => {
  const first = await connected();
  const token = vendor.refresh;
  expect(await apps.disconnect(first, "wordpress")).toEqual({ cancelled: true, keptFor: [] });
  expect(vendor.revoked).toEqual([token]);
  expect(await apps.disconnect(first, "wordpress")).toBeNull();

  const second = await connected();
  vendor.canRevoke = false;
  expect(await apps.disconnect(second, "wordpress")).toEqual({ cancelled: false, keptFor: [] });
  expect(await apps.connected(second)).toEqual([]);
});

test("a login that is renewed while disconnecting does not come back", async () => {
  const connection = { companyId: await addCompany(), app: "calendly" as const, account: "vendor" };
  await connections.renew(connection, "late");
  expect(await connections.secret(connection)).toBeNull();
});

describe("Google", () => {
  const READ = "https://www.googleapis.com/auth/gmail.readonly";
  const WRITE = "https://www.googleapis.com/auth/gmail.compose";
  const DRAFT = { to: "a@b.example", subject: "Hi", body: "Hello" };
  const own = { id: "our-app", secret: "our-secret" };
  const at = (app: VendorApp): VendorApp => ({
    ...app,
    server: `${address}/mcp`,
    signIn: {
      ...app.signIn,
      token: `${address}/token`,
      revoke: `${address}/revoke`,
    },
  });
  const open = (google: typeof own | null) =>
    createVendorApps(connections, {
      catalog: {
        ...vendorApps,
        gmail: at(vendorApps.gmail),
        google_docs: at(vendorApps.google_docs),
      },
      google,
    });
  const signInTo = async (app: "gmail" | "google_docs", granted: string) => {
    vendor.granted = granted;
    const started = await apps.start(app, HERE);
    const url = new URL(started.url);
    vendor.challenge = url.searchParams.get("code_challenge") ?? "";
    const state = url.searchParams.get("state") ?? "";
    return { url, login: await started.finish(new URL(`${HERE}?code=code&state=${state}`)) };
  };
  const withGmail = async () => {
    const companyId = await addCompany();
    await apps.save(companyId, "gmail", (await signInTo("gmail", `${WRITE} ${READ}`)).login);
    return companyId;
  };
  beforeEach(() => {
    apps = open(own);
    vendor.tools = [tool("search_threads", "query", "pageSize"), tool("create_draft")];
  });

  test("signs in with our own app, and asks only for what it needs", async () => {
    const { url } = await signInTo("gmail", `${READ} ${WRITE}`);
    expect(url.origin).toBe("https://accounts.google.com");
    expect(Object.fromEntries(url.searchParams)).toMatchObject({
      client_id: "our-app",
      access_type: "offline",
      scope: `${READ} ${WRITE}`,
    });
    expect(url.href).not.toContain("our-secret");
    expect(url.searchParams.has("resource")).toBe(false);
    expect(vendor.form!.get("client_secret")).toBe("our-secret");
    await expect(open(null).start("gmail", HERE)).rejects.toThrow("not set up");
  });

  test("refuses too little and too much permission, without ending other Google apps", async () => {
    await expect(signInTo("gmail", READ)).rejects.toThrow("tick every box");
    await expect(signInTo("gmail", `${READ} ${WRITE} https://mail.google.com/`)).rejects.toThrow(
      "more than we asked for",
    );
    expect(vendor.revoked).toEqual([]);
  });

  test("reads, and renews its login with our app's secret", async () => {
    const companyId = await withGmail();
    vendor.valid = "changed";
    await apps.execute(companyId, "gmail", "search", { query: "in:inbox" });
    expect(vendor.calls).toEqual([
      { name: "search_threads", arguments: { query: "in:inbox", pageSize: 20 } },
    ]);
    expect(vendor.form!.get("client_secret")).toBe("our-secret");
    await expect(apps.execute(companyId, "gmail", "create_draft", {})).rejects.toThrow(
      "not allowed",
    );
  });

  test("makes a draft and says which one", async () => {
    const companyId = await withGmail();
    expect(await apps.canDraftEmail(companyId)).toBe(true);
    vendor.answer = { status: 200, result: { structuredContent: { id: "r-1" } } };
    expect(await apps.draftEmail(companyId, DRAFT)).toEqual({ id: "r-1" });
    expect(vendor.calls).toEqual([
      { name: "create_draft", arguments: { to: ["a@b.example"], subject: "Hi", body: "Hello" } },
    ]);
  });

  test("never calls a draft made without its ID", async () => {
    const companyId = await withGmail();
    await expect(apps.draftEmail(companyId, DRAFT)).rejects.toThrow("did not say which draft");
    expect(vendor.calls).toHaveLength(1);
  });

  test("cannot draft without a yes to drafts, or once the login has ended", async () => {
    const stranger = await addCompany();
    expect(await apps.canDraftEmail(stranger)).toBe(false);
    await expect(apps.draftEmail(stranger, DRAFT)).rejects.toThrow(NotConnectedError);

    const companyId = await addCompany();
    const { login } = await signInTo("gmail", `${READ} ${WRITE}`);
    await apps.save(companyId, "gmail", { ...login, expiresAt: Date.now() });
    vendor.refresh = "cancelled";
    expect(await apps.canDraftEmail(companyId)).toBe(false);
  });

  test("cancels at Google only with the last Google app, because that ends all of them", async () => {
    const companyId = await withGmail();
    const docs = await signInTo(
      "google_docs",
      "https://www.googleapis.com/auth/documents.readonly",
    );
    await apps.save(companyId, "google_docs", docs.login);
    expect(await apps.disconnect(companyId, "gmail")).toEqual({
      cancelled: false,
      keptFor: ["google_docs"],
    });
    expect(vendor.revoked).toEqual([]);
    expect(await apps.connected(companyId)).toEqual(["google_docs"]);
    expect(await apps.disconnect(companyId, "google_docs")).toEqual({
      cancelled: true,
      keptFor: [],
    });
    expect(vendor.revoked).toHaveLength(1);
  });
});

test("every app only uses safe addresses, reads, and says what it allows", () => {
  for (const name of vendorAppNames) {
    const { label, server: url, signIn, reads } = vendorApps[name];
    for (const link of [url, signIn.register, signIn.authorize, signIn.token, signIn.revoke]) {
      if (link) expect(link).toMatch(/^https:\/\//);
    }
    expect(vendorConsentText(name)).toContain(label);
    for (const { tool, fixed = {}, inputs = [] } of Object.values(reads)) {
      expect(tool).not.toMatch(/write|create|update|delete|cancel|send|manage/i);
      expect(inputs.filter((input) => input in fixed)).toEqual([]);
      // A tool that can do anything must have its action pinned.
      if (tool === "execute") expect(fixed["name"]).toMatch(/(-list|-sites|-overview)$/);
    }
  }
});
