import { agentThreads, auditLog, companies, ideas } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, expect, it } from "vitest";
import { forgetHermesWork } from "./forget.js";

let database: TestDatabase;
beforeAll(async () => (database = await createTestDatabase()));
afterAll(() => database.close());

it("deletes one company's conversations, ideas and questions, and no one else's", async () => {
  const { admin } = database;
  const add = async (name: string) => {
    const [company] = await admin.insert(companies).values({ name }).returning();
    const companyId = company!.id;
    await admin.insert(agentThreads).values({ companyId });
    await admin.insert(ideas).values({
      companyId,
      topic: "topic",
      noticed: "n",
      evidence: "e",
      why: "w",
      action: { kind: "advice", text: "t" },
    });
    await admin.insert(auditLog).values({
      companyId,
      event: "research.asked",
      subject: "s",
      detail: { question: name },
    });
    return companyId;
  };
  const mine = await add("mine");
  const theirs = await add("theirs");

  await forgetHermesWork(database.db, mine);

  expect(await admin.select({ id: agentThreads.companyId }).from(agentThreads)).toEqual([
    { id: theirs },
  ]);
  expect(await admin.select({ id: ideas.companyId }).from(ideas)).toEqual([{ id: theirs }]);
  const log = await admin.select().from(auditLog).orderBy(auditLog.detail);
  expect(log.map(({ companyId, detail }) => [companyId, detail])).toEqual([
    [mine, {}],
    [theirs, { question: "theirs" }],
  ]);
});
