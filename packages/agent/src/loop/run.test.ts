import { parseCompanyId, type CompanyId, type Message } from "@nilobot/core";
import { agentRuns, companies, spendEntries } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import {
  createInference,
  ModelError,
  type ModelAdapter,
  type ModelReply,
  type ModelRequest,
} from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import { createBudget } from "@nilobot/policy";
import { startRuntime, type Runtime } from "@nilobot/runtime";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { z } from "zod";
import { remember } from "../tools/remember.js";
import { createToolbox, defineTool } from "../tools/tool.js";
import {
  onlyRunningRun,
  postMessage,
  readHistory,
  startThread,
  type ThreadRef,
} from "./conversation.js";
import { startDispatcher } from "./dispatch.js";
import { followThread, type LiveEvent } from "./live.js";
import { createAgentRun, groupCalls } from "./run.js";

let database: TestDatabase;
let runtime: Runtime;
let dispatcher: { stop(): Promise<void> };
let companyId: CompanyId;
let thread: ThreadRef;

/** Decides what the pretend model answers. */
let model: (request: ModelRequest) => Partial<ModelReply> | Promise<Partial<ModelReply>>;
const adapter: ModelAdapter = async (request) => ({
  text: "",
  toolCalls: [],
  inputTokens: 100,
  cachedInputTokens: 0,
  outputTokens: 10,
  cost: 0.01,
  firstOutputMs: 1,
  ...(await model(request)),
});
let lookup: () => Promise<unknown>;
const hidden = vi.fn(() => Promise.resolve("secret"));

const last = ({ messages }: ModelRequest) => messages.at(-1)!;
const use = (name: string, input: unknown = {}, id = "a") => ({
  id,
  name,
  arguments: JSON.stringify(input),
});
const addCompany = async (monthlySpendCapMicros = 20_000_000) => {
  const [company] = await database.admin
    .insert(companies)
    .values({ name: "Shop", websiteUrl: "shop.test", monthlySpendCapMicros })
    .returning();
  return company!.id;
};
const say = (text: string) => postMessage(database.db, thread, text);
const history = () => readHistory(database.db, thread);
const runs = () =>
  database.admin.select().from(agentRuns).where(eq(agentRuns.threadId, thread.threadId));
const settled = (count = 1) =>
  vi.waitFor(
    async () => {
      const all = await runs();
      expect(all).toHaveLength(count);
      expect(all.every(({ status }) => status !== "running")).toBe(true);
      return all;
    },
    { timeout: 20_000, interval: 50 },
  );

beforeAll(async () => {
  database = await createTestDatabase();
  const { db, url: databaseUrl } = database;
  const route = {
    baseUrl: "",
    model: "pretend",
    contextTokens: 100_000,
    maxPrice: { input: 1, output: 1 },
  };
  const memory = createMemory(db);
  const agentRun = createAgentRun({
    db,
    memory,
    inference: createInference({
      budget: createBudget(db),
      routes: { reasoning: route, fast: route },
      adapter,
    }),
    toolbox: createToolbox([
      remember(memory),
      defineTool({
        name: "look_up",
        description: "Looks something up",
        input: z.object({}),
        effect: "read",
        activity: "Looking it up",
        run: () => lookup(),
      }),
      defineTool({
        name: "hidden",
        description: "Never offered",
        input: z.object({}),
        effect: "read",
        activity: "Hiding",
        available: () => false,
        run: hidden,
      }),
    ]),
    situation: () => Promise.resolve("Connected apps: none"),
    limits: { maxTurns: 4 },
  });
  runtime = await startRuntime({ databaseUrl: database.adminUrl, workflows: [agentRun] });
  dispatcher = await startDispatcher({ db, databaseUrl, runtime, agentRun });
}, 30_000);
afterAll(async () => {
  await dispatcher.stop();
  await runtime.stop();
  await database.close();
});
beforeEach(async () => {
  companyId = await addCompany();
  thread = await startThread(database.db, companyId);
  lookup = () => Promise.resolve("42");
});

it("uses tools until it can answer, and shows progress", async () => {
  model = (request) => {
    const message = last(request);
    if (message.role === "user") return { toolCalls: [use("look_up")] };
    request.onText?.("It is ");
    request.onText?.("42");
    return { text: "It is 42" };
  };
  const events: LiveEvent[] = [];
  const live = await followThread(database.url, thread.threadId, (event) => events.push(event));
  await say("What is it?");
  const [run] = await settled();
  await vi.waitFor(() => expect(events.at(-1)?.type).toBe("finished"));
  await live.close();

  expect(await history()).toEqual([
    { role: "user", text: "What is it?" },
    { role: "assistant", text: "", toolCalls: [use("look_up")] },
    { role: "tool", callId: "a", text: "42" },
    { role: "assistant", text: "It is 42", toolCalls: [] },
  ]);
  expect(run).toMatchObject({ status: "done", costMicros: 20_000 });
  expect(events).toEqual([
    { type: "thinking" },
    { type: "working", activity: "Looking it up" },
    { type: "thinking" },
    { type: "text", text: "It is 42" },
    { type: "finished", runId: run!.id },
  ]);
}, 30_000);

it("refuses a tool it did not offer, even if the model names it", async () => {
  let offered: string[] = [];
  model = (request) => {
    offered = request.tools.map(({ name }) => name);
    return last(request).role === "user" ? { toolCalls: [use("hidden")] } : { text: "Done" };
  };
  await say("Try it");
  await settled();
  expect(offered).not.toContain("hidden");
  expect(hidden).not.toHaveBeenCalled();
  expect((await history())[2]).toHaveProperty("text", expect.stringContaining("not open"));
}, 30_000);

it("reads a message sent while it is working, without starting a second run", async () => {
  let release: (() => void) | undefined;
  lookup = () => new Promise((resolve) => (release = () => resolve("42")));
  model = (request) =>
    request.messages.length === 2 ? { toolCalls: [use("look_up")] } : { text: "Both answered" };
  await say("First");
  // Until the tool has started. The call is saved a little before that.
  await vi.waitFor(() => expect(release).toBeDefined(), { timeout: 10_000 });
  await say("Second");
  release!();
  await settled();
  expect((await history()).map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "tool",
    "user",
    "assistant",
  ]);
}, 30_000);

it("goes on when a message arrives just as it answers", async () => {
  model = async (request) => {
    if (request.messages.length > 2) return { text: "Second answer" };
    await say("One more thing");
    return { text: "First answer" };
  };
  await say("Question");
  await settled();
  expect((await history()).at(-1)).toMatchObject({ text: "Second answer" });
}, 30_000);

it("runs reads at the same time and keeps every result with its call", async () => {
  let running = 0;
  let most = 0;
  lookup = async () => {
    const mine = ++running;
    most = Math.max(most, running);
    await new Promise((resolve) => setTimeout(resolve, 200));
    running -= 1;
    return `${mine}`;
  };
  let results: Message[] = [];
  model = ({ messages }) => {
    results = messages.slice(3);
    return results.length > 0
      ? { text: "Done" }
      : { toolCalls: ["a", "b", "c"].map((id) => use("look_up", {}, id)) };
  };
  await say("Look at three things");
  await settled();
  expect(most).toBe(3);
  expect(results).toMatchObject([{ callId: "a" }, { callId: "b" }, { callId: "c" }]);
}, 30_000);

it("remembers in later conversations, but not for other companies", async () => {
  const fact = { fact: "Closed on Mondays", source: "owner" };
  model = (request) =>
    last(request).role === "user" ? { toolCalls: [use("remember", fact)] } : { text: "Noted" };
  await say("We are closed on Mondays");
  await settled();

  let system: Message;
  model = ({ messages }) => {
    system = messages[0]!;
    return { text: "Hi" };
  };
  thread = await startThread(database.db, companyId);
  await say("Hi");
  await settled();
  expect(system!).toHaveProperty("text", expect.stringContaining(fact.fact));

  thread = await startThread(database.db, await addCompany());
  await say("Hi");
  await settled();
  expect(system!).toHaveProperty("text", expect.not.stringContaining(fact.fact));
}, 30_000);

it("wraps up at the limit, even if the model wants to go on", async () => {
  model = () => ({ text: "Still looking", toolCalls: [use("look_up")] });
  await say("Never stop");
  await settled();
  const messages = await history();
  expect(messages.filter(({ role }) => role === "assistant")).toHaveLength(4);
  expect(messages.at(-1)).toEqual({ role: "assistant", text: "Still looking", toolCalls: [] });
}, 30_000);

it("tries again after a hiccup, and explains itself when it cannot go on", async () => {
  const log = vi.spyOn(console, "error").mockReturnValue();
  let attempts = 0;
  model = () => {
    attempts += 1;
    if (attempts === 1) throw new ModelError("Busy", { retryable: true, maybeCharged: false });
    return { text: "Back again" };
  };
  await say("Hi");
  await settled();
  expect((await history()).at(-1)).toMatchObject({ text: "Back again" });

  model = () => {
    throw new ModelError("Bad key", { retryable: false, maybeCharged: false });
  };
  await say("Hi again");
  const all = await settled(2);
  expect(all).toContainEqual(expect.objectContaining({ status: "failed", failure: "Bad key" }));
  expect((await history()).at(-1)).toHaveProperty("text", expect.stringContaining("went wrong"));

  // The conversation still works afterwards.
  model = () => ({ text: "Fine now" });
  await say("And now?");
  await settled(3);
  expect((await history()).at(-1)).toMatchObject({ text: "Fine now" });
  log.mockRestore();
}, 40_000);

it("stops at the spending cap and says so", async () => {
  thread = await startThread(database.db, await addCompany(10));
  model = vi.fn();
  await say("Hi");
  const [run] = await settled();
  expect(run).toMatchObject({ status: "failed", failure: "over-cap" });
  expect((await history()).at(-1)).toHaveProperty("text", expect.stringContaining("limit"));
  expect(model).not.toHaveBeenCalled();
  const spent = database.admin
    .select()
    .from(spendEntries)
    .where(eq(spendEntries.companyId, thread.companyId));
  expect(await spent).toEqual([]);
}, 30_000);

it("stores text that Postgres would refuse", async () => {
  lookup = () => Promise.resolve("a\0b\ud83d");
  model = (request) =>
    last(request).role === "user" ? { toolCalls: [use("look_up")] } : { text: "ok\0" };
  await say("Hi\0");
  await settled();
  expect((await history())[2]).toHaveProperty("text", "ab�");
}, 30_000);

it("ignores a message delivered twice, and refuses another company's conversation", async () => {
  model = () => ({ text: "Hi" });
  await postMessage(database.db, thread, "Hi", { key: "sms-1" });
  await settled();
  await postMessage(database.db, thread, "Hi", { key: "sms-1" });
  expect(await history()).toHaveLength(2);
  const stolen = { ...thread, companyId: parseCompanyId(crypto.randomUUID()) };
  await expect(postMessage(database.db, stolen, "Hi")).rejects.toThrow("not found");
  expect(await readHistory(database.db, stolen)).toEqual([]);
}, 30_000);

it("groups neighbouring reads", () => {
  const [read, write] = [{ readOnly: true }, { readOnly: false }];
  expect(groupCalls([read, read, write, write, read])).toEqual([[0, 1], [2], [3], [4]]);
  expect(groupCalls([])).toEqual([]);
});

it("tells the model what the company has, and charges every call to the run", async () => {
  let system = "";
  model = (request) => {
    system = request.messages[0]!.role === "system" ? request.messages[0]!.text : "";
    return last(request).role === "user" ? { toolCalls: [use("look_up")] } : { text: "42" };
  };
  await say("What is it?");
  const [run] = await settled();
  expect(system).toContain("Connected apps: none");
  // Two calls of one cent.
  expect(await createBudget(database.db).spentOn(companyId, run!.id)).toBe(20_000);
});

it("knows which run is going on only when there is exactly one", async () => {
  const start = () =>
    database.admin.insert(agentRuns).values({ companyId, threadId: thread.threadId }).returning();
  expect(await onlyRunningRun(database.db, companyId)).toBeNull();
  const [run] = await start();
  expect(await onlyRunningRun(database.db, companyId)).toBe(run!.id);
  thread = await startThread(database.db, companyId);
  await start();
  expect(await onlyRunningRun(database.db, companyId)).toBeNull();
});
