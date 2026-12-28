import { randomUUID } from "node:crypto";
import {
  googleAppNames,
  googleApps,
  McpError,
  vendorAppNames,
  vendorApps,
  type ConnectedApps,
} from "@nilobot/capabilities";
import { parseCompanyId, type Message } from "@nilobot/core";
import { agentRuns, agentThreads, companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createRunStore, forgetConversationsThatUsed, startThread } from "../loop/conversation.js";
import { appToolNames, connectedAppTools } from "./connected-apps.js";
import { googleAppTools } from "./google.js";
import { createToolbox } from "./tool.js";

const companyId = parseCompanyId(randomUUID());
const execute = vi.fn<ConnectedApps["execute"]>().mockResolvedValue({ ok: true });
const apps: ConnectedApps = {
  connected: () => Promise.resolve(["gmail", "google_drive", "stripe"]),
  execute,
};
const toolbox = createToolbox(connectedAppTools(apps));

const owner: Message = { role: "user", text: "Anything to answer?" };
const opened = (task: string): Message => ({
  role: "assistant",
  text: "",
  toolCalls: [{ id: "a", name: "open_task", arguments: JSON.stringify({ task }) }],
});
const offered = async (...history: Message[]) =>
  (await toolbox.specs({ companyId, history })).map(({ name }) => name);

it("offers a task's tools only once it is open, and only for connected apps", async () => {
  expect(await offered(owner)).toEqual(["open_task"]);
  expect(await offered(owner, opened("email"))).toEqual([
    "open_task",
    "search_email",
    "read_email",
  ]);
  // Docs and Sheets are not connected.
  expect(await offered(owner, opened("files"))).toEqual(["open_task", "find_file"]);
});

it("closes a task when the owner says something new", async () => {
  expect(await offered(owner, opened("email"), owner)).toEqual(["open_task"]);
  expect(await toolbox.offers("search_email", { companyId, history: [owner] })).toBe(false);
});

it("sends only what the app allows, and escapes what goes into a search", async () => {
  const context = { companyId, idempotencyKey: "k", signal: new AbortController().signal };
  const call = { id: "a", name: "find_file", arguments: '{"words":"Jo\'s menu"}' };
  await toolbox.call(call, context);
  expect(execute.mock.lastCall!.slice(0, 3)).toEqual([
    companyId,
    "google_drive",
    "GOOGLEDRIVE_FIND_FILE",
  ]);
  expect(execute.mock.lastCall![3]["q"]).toContain("Jo\\'s menu");
});

it("lets the input choose only between allowed reads", async () => {
  const context = { companyId, idempotencyKey: "k", signal: new AbortController().signal };
  const list = (what: string) =>
    toolbox.call(
      {
        id: "a",
        name: "list_from_stripe",
        arguments: JSON.stringify({ what, from: "2026-12-01", to: "2026-12-02" }),
      },
      context,
    );
  await list("payouts");
  expect(execute.mock.lastCall!.slice(1, 4)).toEqual([
    "stripe",
    "payouts",
    { parameters: { limit: 20, created: { gte: 1796083200, lte: 1796255999 } } },
  ]);
  execute.mockClear();
  expect(await list("PostRefunds")).toContain("wrong input");
  expect(execute).not.toHaveBeenCalled();
});

it("tells the model what an app said, but not what broke on our side", async () => {
  const context = { companyId, idempotencyKey: "k", signal: new AbortController().signal };
  const call = { id: "a", name: "get_stripe_balance", arguments: "{}" };
  const log = vi.spyOn(console, "error").mockReturnValue();
  execute.mockRejectedValueOnce(new McpError("No such account"));
  expect(await toolbox.call(call, context)).toBe("Error: Stripe said: No such account");
  execute.mockRejectedValueOnce(new McpError("internal detail", 500));
  expect(await toolbox.call(call, context)).toContain("Stripe did not answer");
  execute.mockRejectedValueOnce(new Error("secret detail"));
  expect(await toolbox.call(call, context)).not.toContain("secret");
  log.mockRestore();
});

it("has a tool for everything each app allows, and for nothing else", async () => {
  expect(googleAppTools.map(({ action }) => action).sort()).toEqual(
    googleAppNames.flatMap((app) => googleApps[app].tools).sort(),
  );

  const context = { companyId, idempotencyKey: "k", signal: new AbortController().signal };
  const day = { from: "2026-12-01", to: "2026-12-02" };
  const inputs: Record<string, object[]> = {
    list_bookings: [{ user_uri: "https://api.calendly.com/users/A", ...day }],
    list_booking_guests: [{ booking_id: randomUUID() }],
    search_notion: [{ query: "menu" }],
    read_notion_page: [{ id: "page" }],
    list_from_stripe: [
      "payments",
      "refunds",
      "payouts",
      "invoices",
      "subscriptions",
      "customers",
      "disputes",
    ].map((what) => ({ what, ...day })),
    list_paypal_payments: [day],
    list_from_paypal: [{ what: "invoices" }, { what: "disputes" }],
    list_social_channels: [{ organization_id: "o" }],
    list_social_posts: [{ organization_id: "o" }],
    social_media_results: [{ organization_id: "o", ...day }],
    read_wordpress_site: ["posts", "pages", "comments", "visitors"].map((what) => ({
      site: "example.com",
      what,
    })),
    read_wix_site: [
      { site_id: "s", what: "orders" },
      { site_id: "s", what: "contacts" },
    ],
  };
  for (const app of vendorAppNames) {
    execute.mockClear();
    for (const name of appToolNames(app)) {
      for (const input of inputs[name] ?? [{}]) {
        const call = { id: "a", name, arguments: JSON.stringify(input) };
        expect(await toolbox.call(call, context)).toBe('{"ok":true}');
      }
    }
    const reads = vendorApps[app].reads;
    expect(execute.mock.calls.map(([, , read]) => read).sort()).toEqual(Object.keys(reads).sort());
    for (const [, used, read, args] of execute.mock.calls) {
      expect(used).toBe(app);
      expect(Object.keys(args).sort()).toEqual([...(reads[read]!.inputs ?? [])].sort());
    }
  }
});

let database: TestDatabase;
beforeAll(async () => (database = await createTestDatabase()));
afterAll(() => database.close());

it("forgets the conversations that hold an app's data, and only this company's", async () => {
  const { db } = database;
  const add = async () => {
    const [row] = await db.insert(companies).values({ name: "Test" }).returning();
    return row!.id;
  };
  const [mine, theirs] = [await add(), await add()];
  const use = async (company: typeof mine, tool?: string) => {
    const thread = await startThread(db, company);
    if (tool) {
      const store = createRunStore(db, thread);
      const [run] = await db.insert(agentRuns).values(thread).returning();
      await store.saveReply(run!.id, {
        key: "r",
        content: {
          role: "assistant",
          text: "",
          toolCalls: [{ id: "a", name: tool, arguments: "{}" }],
        },
        mustEnd: true,
      });
    }
    return thread.threadId;
  };
  await use(mine, "read_email");
  const kept = [await use(mine), await use(mine, "find_file"), await use(theirs, "read_email")];

  expect(await forgetConversationsThatUsed(db, mine, appToolNames("gmail"))).toBe(1);
  const left = await db.select({ id: agentThreads.id }).from(agentThreads);
  expect(left.map(({ id }) => id).sort()).toEqual(kept.sort());
});
