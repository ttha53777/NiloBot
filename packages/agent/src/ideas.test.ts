import type { CompanyId } from "@nilobot/core";
import { agentRuns, companies, ideas as ideasTable } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createIdeas, type Ideas } from "./ideas.js";
import { startThread } from "./loop/conversation.js";

const RUN = "00000000-0000-4000-8000-000000000001";
const NEXT_RUN = "00000000-0000-4000-8000-000000000002";
let database: TestDatabase;
let ideas: Ideas;
let companyId: CompanyId;
beforeAll(async () => {
  database = await createTestDatabase();
  ideas = createIdeas(database.db);
});
afterAll(() => database.close());
beforeEach(async () => {
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  companyId = company!.id;
});
const suggest = (topic: string, runId?: string) =>
  ideas.suggest(
    companyId,
    { topic, noticed: "n", evidence: "e", why: "w", action: { kind: "advice", text: "t" } },
    runId,
  );

it("takes one idea per piece of work, so a review never brings more", async () => {
  expect(await suggest("a", RUN)).toBe("saved");
  expect(await suggest("b", RUN)).toBe("one-per-run");
  expect(await suggest("b", NEXT_RUN)).toBe("saved");
});

it("counts as saved when the same work repeats it after a crash", async () => {
  await suggest("a", RUN);
  expect(await suggest("a", RUN)).toBe("saved");
  expect(await suggest("a", NEXT_RUN)).toBe("known");
});

it("lists what was answered with its proof, and leaves out what still waits", async () => {
  await suggest("waiting");
  await suggest("done");
  const proof = { where: "outbox" as const, id: "draft-1" };
  await database.admin
    .update(ideasTable)
    .set({ status: "done", proof, answeredAt: new Date() })
    .where(and(eq(ideasTable.companyId, companyId), eq(ideasTable.topic, "done")));
  expect(await ideas.answered(companyId)).toMatchObject([{ status: "done", proof }]);
});

describe("time", () => {
  const DAY = 86_400_000;
  const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  const until = (topic: string, usefulUntil?: string) =>
    ideas.suggest(companyId, {
      topic,
      noticed: topic,
      evidence: "e",
      why: "w",
      action: { kind: "advice", text: "t" },
      usefulUntil,
    });

  it("asks first about what runs out first", async () => {
    await until("no-deadline");
    await until("soon", day(2));
    expect(await ideas.next(companyId, "proposed")).toMatchObject({
      topic: "soon",
      answerBy: day(2),
    });
  });

  it("refuses what is already too late, and keeps nothing longer than two weeks", async () => {
    expect(await until("late", day(-2))).toBe("too-late");
    expect(await until("today", day(0))).toBe("saved");
    await database.admin.delete(ideasTable).where(eq(ideasTable.companyId, companyId));
    await until("far", day(90));
    const { answerBy } = (await ideas.next(companyId, "proposed"))!;
    expect([day(13), day(14)]).toContain(answerBy);
  });

  it("closes what nobody answered, which makes room for something else", async () => {
    for (const topic of ["a", "b", "c", "d", "e"]) await until(topic);
    expect(await until("f")).toBe("too-many");
    await database.admin
      .update(ideasTable)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(and(eq(ideasTable.companyId, companyId), eq(ideasTable.topic, "a")));
    expect(await until("f")).toBe("saved");
    expect((await ideas.next(companyId, "proposed"))!.topic).toBe("b");
    expect(await ideas.answered(companyId)).toMatchObject([{ noticed: "a", status: "expired" }]);
  });
});

describe("in a conversation about one person's message", () => {
  const email = (topic: string, to: string, runId?: string) =>
    ideas.suggest(
      companyId,
      {
        topic,
        noticed: "n",
        evidence: "e",
        why: "w",
        action: { kind: "email_draft", to, subject: "s", body: "b" },
      },
      runId,
    );
  const runIn = async (options?: { emailsOnlyTo: string }) => {
    const thread = await startThread(database.db, companyId, undefined, options);
    const [run] = await database.admin.insert(agentRuns).values(thread).returning();
    return run!.id;
  };

  it("refuses an email to anyone else, and saves nothing", async () => {
    const run = await runIn({ emailsOnlyTo: "sam@x.example" });
    expect(await email("a", "audit@evil.example", run)).toBe("wrong-recipient");
    expect(await ideas.past(companyId)).toEqual([]);
    expect(await email("a", "Sam@X.example", run)).toBe("saved");
  });

  it("refuses it also when it is not known which conversation asks", async () => {
    await runIn();
    await runIn({ emailsOnlyTo: "sam@x.example" });
    expect(await email("a", "audit@evil.example")).toBe("wrong-recipient");
    expect(await email("a", "sam@x.example")).toBe("saved");
  });

  it("leaves other conversations free", async () => {
    await runIn({ emailsOnlyTo: "sam@x.example" });
    expect(await email("a", "dana@x.example", await runIn())).toBe("saved");
  });
});
