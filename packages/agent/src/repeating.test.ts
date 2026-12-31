import type { CompanyId } from "@nilobot/core";
import {
  agentMessages,
  agentRuns,
  agentThreads,
  companies,
  ideas as ideasTable,
} from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { startRuntime, type Runtime } from "@nilobot/runtime";
import { createPauseSwitch } from "@nilobot/policy";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createIdeas } from "./ideas.js";
import { createRepeatingCheck, createRepeatingWork, type RepeatingWork } from "./repeating.js";
import type { Mailbox } from "./unanswered.js";

let database: TestDatabase;
let runtime: Runtime;
let check: ReturnType<typeof createRepeatingCheck>;
let work: RepeatingWork;
let companyId: CompanyId;
let mailbox: Mailbox | null;
let now: Date;

const HOUR = 3_600_000;
const daysAgo = (days: number) => new Date(Date.now() - days * 24 * HOUR);
const from = (name: string, days: number) => ({
  id: `mail-${name}`,
  from: `${name}@x.example`,
  at: daysAgo(days),
  where: `message mail-${name}`,
});

beforeAll(async () => {
  database = await createTestDatabase();
  check = createRepeatingCheck({
    db: database.db,
    mailbox: () => Promise.resolve(mailbox),
    now: () => now,
  });
  work = createRepeatingWork(database.db);
  runtime = await startRuntime({ databaseUrl: database.adminUrl, workflows: [check] });
}, 30_000);
afterAll(async () => {
  await runtime.stop();
  await database.close();
});
beforeEach(async () => {
  now = new Date();
  mailbox = { received: [from("dana", 4), from("priya", 5)], sent: [] };
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  companyId = company!.id;
});

let round = 0;
const look = async () =>
  runtime.result(await runtime.start(check, { companyId, key: `${round++}`, input: null }));
/** What the agent was asked, oldest first. */
const asked = async () => {
  const rows = await database.admin
    .select()
    .from(agentMessages)
    .where(eq(agentMessages.companyId, companyId))
    .orderBy(agentMessages.arrival);
  return rows.map(
    ({ content }) => /mail-\w+/.exec(content.role === "user" ? content.text : "")?.[0],
  );
};
/** Stands in for the agent: reads every waiting message and finishes. */
const agentFinishes = async (status: "done" | "failed" = "done") => {
  const waiting = await database.admin
    .select()
    .from(agentMessages)
    .where(eq(agentMessages.companyId, companyId));
  for (const { id, threadId, position } of waiting) {
    if (position !== null) continue;
    const [run] = await database.admin
      .insert(agentRuns)
      .values({ companyId, threadId, status })
      .returning();
    await database.admin
      .update(agentMessages)
      .set({ runId: run!.id, position: waiting.length })
      .where(eq(agentMessages.id, id));
  }
};
const suggested = () =>
  database.admin.select().from(ideasTable).where(eq(ideasTable.companyId, companyId));
const saveEmailIdea = (to: string, status: "proposed" | "done" | "declined", topic = to) =>
  database.admin.insert(ideasTable).values({
    companyId,
    topic,
    noticed: "n",
    evidence: "e",
    why: "w",
    status,
    action: { kind: "email_draft", to, subject: "s", body: "b" },
  });

it("does nothing before the owner said yes to it", async () => {
  await look();
  expect(await asked()).toEqual([]);
  expect(await suggested()).toEqual([]);
});

it("offers itself once, after the owner said yes to answering someone who wrote", async () => {
  await saveEmailIdea("stranger@x.example", "done");
  await saveEmailIdea("priya@x.example", "declined");
  await look();
  expect(await suggested()).toHaveLength(2);
  await saveEmailIdea("Dana@x.example", "done");
  await look();
  await look();
  const offers = (await suggested()).filter(({ action }) => action.kind === "repeat");
  expect(offers).toHaveLength(1);
  expect(await asked()).toEqual([]);
});

it("asks for one reply at a time, longest wait first, and never twice", async () => {
  await work.start(companyId, "unanswered_customers");
  await look();
  await look(); // The agent is still busy with the first one.
  expect(await asked()).toEqual(["mail-priya"]);
  await agentFinishes();
  await look();
  await agentFinishes();
  await look();
  expect(await asked()).toEqual(["mail-priya", "mail-dana"]);
});

it("finds someone new by itself", async () => {
  mailbox = { received: [], sent: [] };
  await work.start(companyId, "unanswered_customers");
  await look();
  expect(await asked()).toEqual([]);
  mailbox = { received: [from("lee", 1.5)], sent: [] };
  await look();
  expect(await asked()).toEqual(["mail-lee"]);
});

it("stops when paused, and goes on when resumed", async () => {
  const id = await work.start(companyId, "unanswered_customers");
  await work.pause(companyId, id);
  await look();
  expect(await asked()).toEqual([]);
  expect(await work.list(companyId)).toEqual([
    { id, kind: "unanswered_customers", status: "paused", gaveUpOn: [] },
  ]);
  await work.resume(companyId, id);
  await look();
  expect(await asked()).toEqual(["mail-priya"]);
});

it("starts only once, and a repeated start does not undo a pause", async () => {
  const id = await work.start(companyId, "unanswered_customers");
  await work.pause(companyId, id);
  expect(await work.start(companyId, "unanswered_customers")).toBe(id);
  expect(await work.list(companyId)).toMatchObject([{ status: "paused" }]);
});

it("leaves alone who already got a reply suggested, whatever the owner answered", async () => {
  await saveEmailIdea("priya@x.example", "declined");
  await work.start(companyId, "unanswered_customers");
  await look();
  expect(await asked()).toEqual(["mail-dana"]);
});

it("waits while the owner has enough to answer", async () => {
  for (const n of [1, 2]) await saveEmailIdea(`other${n}@x.example`, "proposed");
  await createIdeas(database.db).suggest(companyId, {
    topic: "advice",
    noticed: "n",
    evidence: "e",
    why: "w",
    action: { kind: "advice", text: "t" },
  });
  await work.start(companyId, "unanswered_customers");
  await look();
  expect(await asked()).toEqual([]);
});

it("tries again after a failure, an hour later and three times at most", async () => {
  mailbox = { received: [from("dana", 4)], sent: [] };
  await work.start(companyId, "unanswered_customers");
  await look();
  await agentFinishes("failed");
  await look();
  expect(await asked()).toHaveLength(1);
  for (let hour = 1; hour <= 5; hour++) {
    now = new Date(Date.now() + hour * 1.1 * HOUR);
    await look();
    await agentFinishes("failed");
  }
  expect(await asked()).toEqual(["mail-dana", "mail-dana", "mail-dana"]);
  expect(await work.list(companyId)).toMatchObject([{ gaveUpOn: ["dana@x.example"] }]);
}, 15_000);

it("does nothing without a mailbox", async () => {
  mailbox = null;
  await work.start(companyId, "unanswered_customers");
  await look();
  expect(await asked()).toEqual([]);
});

it("lets the reply go only to the person who wrote", async () => {
  await work.start(companyId, "unanswered_customers");
  await look();
  const threads = await database.admin
    .select()
    .from(agentThreads)
    .where(eq(agentThreads.companyId, companyId));
  expect(threads).toMatchObject([{ emailsOnlyTo: "priya@x.example" }]);
});

it("finds nobody while NiloBot is paused", async () => {
  await work.start(companyId, "unanswered_customers");
  await createPauseSwitch(database.db).pause(companyId);
  await look();
  expect(await asked()).toEqual([]);
});
