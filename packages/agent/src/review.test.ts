import type { CompanyId } from "@nilobot/core";
import { agentMessages, companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { startRuntime, type Runtime } from "@nilobot/runtime";
import { createPauseSwitch } from "@nilobot/policy";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createDailyReview } from "./review.js";

let database: TestDatabase;
let runtime: Runtime;
let companyId: CompanyId;
let today = new Date("2026-12-29T13:00:00Z");
let hasSomething = true;
let review: ReturnType<typeof createDailyReview>;

beforeAll(async () => {
  database = await createTestDatabase();
  review = createDailyReview({
    db: database.db,
    hasSomething: () => Promise.resolve(hasSomething),
    now: () => today,
  });
  runtime = await startRuntime({ databaseUrl: database.adminUrl, workflows: [review] });
}, 30_000);
afterAll(async () => {
  await runtime.stop();
  await database.close();
});
beforeEach(async () => {
  hasSomething = true;
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  companyId = company!.id;
});
const start = async (key: string) =>
  runtime.result(await runtime.start(review, { companyId, key, input: null }));
const asked = () =>
  database.admin.select().from(agentMessages).where(eq(agentMessages.companyId, companyId));

it("asks once a day, however often it is started, and in a new conversation each day", async () => {
  await Promise.all([start("schedule"), start("worker started")]);
  expect(await asked()).toHaveLength(1);
  today = new Date("2026-12-30T13:00:00Z");
  await start("next day");
  const messages = await asked();
  expect(messages).toHaveLength(2);
  expect(new Set(messages.map(({ threadId }) => threadId)).size).toBe(2);
}, 15_000);

it("asks nothing when there is nothing to look at", async () => {
  hasSomething = false;
  await start("empty");
  expect(await asked()).toEqual([]);
}, 15_000);

it("asks nothing while paused", async () => {
  await createPauseSwitch(database.db).pause(companyId);
  await start("paused");
  expect(await asked()).toEqual([]);
}, 15_000);
