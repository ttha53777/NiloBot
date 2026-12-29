import type { CompanyId } from "@nilobot/core";
import { companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createIdeas, type Ideas } from "./ideas.js";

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
