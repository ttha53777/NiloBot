import { randomUUID } from "node:crypto";
import { googleAppNames, googleApps, type LinkedApps } from "@nilobot/capabilities";
import { parseCompanyId, type Message } from "@nilobot/core";
import { agentRuns, agentThreads, companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createRunStore, forgetConversationsThatUsed, startThread } from "../loop/conversation.js";
import { googleToolNames, googleTools } from "./google.js";
import { createToolbox } from "./tool.js";

const companyId = parseCompanyId(randomUUID());
const execute = vi.fn<LinkedApps["execute"]>().mockResolvedValue({ ok: true });
const apps = {
  connected: () => Promise.resolve(["gmail", "google_drive"]),
  execute,
} as unknown as LinkedApps;
const toolbox = createToolbox(googleTools(apps));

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

it("lists every app's tools for forgetting, and uses every allowed action", () => {
  const all = googleTools(apps).map(({ name }) => name);
  expect(["open_task", ...Object.values(googleToolNames).flat()].sort()).toEqual(all.sort());
  expect(googleAppNames.flatMap((app) => googleApps[app].tools).length).toBe(all.length - 1);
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

  expect(await forgetConversationsThatUsed(db, mine, googleToolNames.gmail)).toBe(1);
  const left = await db.select({ id: agentThreads.id }).from(agentThreads);
  expect(left.map(({ id }) => id).sort()).toEqual(kept.sort());
});
