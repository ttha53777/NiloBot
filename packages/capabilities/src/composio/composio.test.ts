import { randomBytes } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { CompanyId } from "@nilobot/core";
import { companies, connections as table } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import { createConnections, type Connections } from "../connections/connections.js";
import { createVault } from "../connections/vault.js";
import { consentText, googleAppNames, googleApps } from "./apps.js";
import { createComposio } from "./client.js";
import { createLinkedApps, type LinkedApps } from "./linked-apps.js";

interface Request {
  method: string;
  path: string;
  key: string | undefined;
  body: Record<string, unknown>;
}

let database: TestDatabase;
let server: Server;
let apps: LinkedApps;
let connections: Connections;
let requests: Request[];
/** What the pretend Composio knows about each account. */
const accounts = new Map<string, { status: string; toolkit: string; userId: string }>();
let made = 0;

function answer({ method, path, body }: Request): [number, unknown] {
  if (path.startsWith("/auth_configs?")) return [200, { items: [] }];
  if (path === "/auth_configs") {
    const { slug } = body["toolkit"] as { slug: string };
    return [201, { auth_config: { id: `ac_${slug}` } }];
  }
  if (path === "/connected_accounts/link") {
    const id = `ca_${++made}`;
    const toolkit = String(body["auth_config_id"]).slice(3);
    accounts.set(id, { status: "INITIATED", toolkit, userId: String(body["user_id"]) });
    return [201, { redirect_url: `https://connect.example/${id}`, connected_account_id: id }];
  }
  if (path === "/connected_accounts/complete_auth") {
    const id = String(body["session_uri"]);
    const account = accounts.get(id);
    if (account?.userId !== body["user_id"]) return [400, { error: { message: "Wrong user" } }];
    return [200, { connected_account_id: id, toolkit_slug: account!.toolkit }];
  }
  if (path.startsWith("/tools/execute/")) {
    return [200, { successful: true, data: { ran: path }, error: null }];
  }
  const id = /^\/connected_accounts\/([^?]+)/.exec(path)![1]!;
  const account = accounts.get(id);
  if (!account) return [404, { error: { message: "Not found" } }];
  if (method === "DELETE") {
    accounts.delete(id);
    return [200, { success: true }];
  }
  return [200, { id, status: account.status, toolkit: { slug: account.toolkit } }];
}

beforeAll(async () => {
  database = await createTestDatabase();
  server = createServer((request, response) => {
    let text = "";
    request.on("data", (chunk: Buffer) => (text += chunk.toString()));
    request.on("end", () => {
      const seen: Request = {
        method: request.method!,
        path: request.url!,
        key: request.headers["x-api-key"] as string | undefined,
        body: (text ? JSON.parse(text) : {}) as Record<string, unknown>,
      };
      requests.push(seen);
      const [status, body] = answer(seen);
      response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as AddressInfo;
  const vault = createVault(randomBytes(32).toString("base64"));
  connections = createConnections(database.db, vault);
  apps = createLinkedApps({
    composio: createComposio("test-key", `http://127.0.0.1:${port}`),
    connections,
  });
});
afterAll(async () => {
  server.close();
  await database.close();
});
beforeEach(() => (requests = []));

async function addCompany(): Promise<CompanyId> {
  const [row] = await database.admin.insert(companies).values({ name: "Test" }).returning();
  return row!.id;
}

/** The owner connects and agrees on Google's page. */
async function connectAnalytics(companyId: CompanyId): Promise<string> {
  const { accountId } = await apps.start(companyId, "google_analytics");
  accounts.get(accountId)!.status = "ACTIVE";
  await apps.finishOnThisComputer(companyId, "google_analytics", accountId);
  return accountId;
}

test("nothing is saved until the owner has agreed", async () => {
  const companyId = await addCompany();
  const { accountId, url } = await apps.start(companyId, "google_analytics");
  expect(url).toContain(accountId);
  expect(await apps.finishOnThisComputer(companyId, "google_analytics", accountId)).toBe(false);
  expect(await apps.connected(companyId)).toEqual([]);
  accounts.get(accountId)!.status = "ACTIVE";
  expect(await apps.finishOnThisComputer(companyId, "google_analytics", accountId)).toBe(true);
  expect(await apps.connected(companyId)).toEqual(["google_analytics"]);

  const [row] = await database.admin.select().from(table).where(eq(table.companyId, companyId));
  expect(row!.consent).toBe(consentText("google_analytics"));
  expect(JSON.stringify(row)).not.toContain(accountId);
  expect(requests.every(({ key }) => key === "test-key")).toBe(true);
});

test("an app that is not switched on cannot be connected", async () => {
  const companyId = await addCompany();
  await expect(apps.start(companyId, "google_maps")).rejects.toThrow("cannot be connected yet");
  expect(requests).toEqual([]);
});

test("each company only ever acts through its own account", async () => {
  const [mine, theirs] = [await addCompany(), await addCompany()];
  const accountId = await connectAnalytics(mine);

  await expect(
    apps.execute(theirs, "google_analytics", "GOOGLE_ANALYTICS_RUN_REPORT", {}),
  ).rejects.toThrow("not connected");
  await apps.execute(mine, "google_analytics", "GOOGLE_ANALYTICS_RUN_REPORT", { query: "a" });
  expect(requests.at(-1)!.body).toEqual({
    connected_account_id: accountId,
    user_id: mine,
    version: googleApps.google_analytics.version,
    arguments: { query: "a" },
  });
});

test("a link someone else opened is not saved", async () => {
  const [mine, attacker] = [await addCompany(), await addCompany()];
  const { accountId } = await apps.start(attacker, "google_analytics");
  // The victim signs in on the attacker's link, and lands back signed in as themselves.
  await expect(apps.confirm(mine, accountId)).rejects.toThrow("Wrong user");
  expect(await apps.connected(mine)).toEqual([]);
  expect(await apps.confirm(attacker, accountId)).toBe("google_analytics");
});

test("only the listed tools run, and only for their own app", async () => {
  const companyId = await addCompany();
  await connectAnalytics(companyId);
  requests = [];
  for (const tool of ["GOOGLE_ANALYTICS_DELETE_PROPERTY", "GOOGLEADS_SEARCH_GAQL"]) {
    await expect(apps.execute(companyId, "google_analytics", tool, {})).rejects.toThrow(
      "not allowed",
    );
  }
  expect(requests).toEqual([]);
});

test("reconnecting and disconnecting cancel the permission at Google", async () => {
  const companyId = await addCompany();
  const first = await connectAnalytics(companyId);
  const second = await connectAnalytics(companyId);
  expect(accounts.has(first)).toBe(false);
  expect(await apps.disconnect(companyId, "google_analytics")).toBe(true);
  expect(accounts.has(second)).toBe(false);
  expect(requests.at(-1)!.path).toContain("revoke_on_delete=true");
  expect(await apps.connected(companyId)).toEqual([]);
  expect(await apps.disconnect(companyId, "google_analytics")).toBe(false);
});

test("an app that used to go through Composio can still be disconnected", async () => {
  const connection = { companyId: await addCompany(), app: "gmail" as const, account: "composio" };
  accounts.set("old", { status: "ACTIVE", toolkit: "gmail", userId: connection.companyId });
  await connections.save(connection, "old", "consent");
  expect(await apps.connected(connection.companyId)).toEqual([]);
  expect(await apps.disconnect(connection.companyId, "gmail")).toBe(true);
  expect(accounts.has("old")).toBe(false);
});

test("the consent says both what we do and what Google allows", () => {
  for (const name of googleAppNames) {
    expect(consentText(name)).toContain(googleApps[name].niloBotDoes);
    expect(consentText(name)).toContain(googleApps[name].googleAllows);
  }
});
