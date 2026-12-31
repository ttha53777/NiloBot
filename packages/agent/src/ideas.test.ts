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
