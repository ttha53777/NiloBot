import type { CompanyId } from "@nilobot/core";
import { auditLog, companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createBudget } from "./budget.js";
import { createPauseSwitch, PausedError, type PauseSwitch } from "./pause.js";
import { createReadGate } from "./reads.js";

let database: TestDatabase;
let pauseSwitch: PauseSwitch;
let companyId: CompanyId;
const addCompany = async () => {
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  return company!.id;
};
beforeAll(async () => {
  database = await createTestDatabase();
  pauseSwitch = createPauseSwitch(database.db);
});
afterAll(() => database.close());
beforeEach(async () => {
  companyId = await addCompany();
});
const log = () =>
  database.admin
    .select()
    .from(auditLog)
    .where(eq(auditLog.companyId, companyId))
    .orderBy(auditLog.createdAt);

it("stops spending until it is switched on again, for this company only", async () => {
  const budget = createBudget(database.db);
  const reserve = (company: CompanyId, key: string) =>
    budget.reserve({ companyId: company, key, purpose: "p", maxMicros: 1 });
  await pauseSwitch.pause(companyId);
  expect(await reserve(companyId, "a")).toEqual({ status: "paused" });
  expect(await reserve(await addCompany(), "a")).toEqual({ status: "reserved" });
  await pauseSwitch.resume(companyId);
  expect(await reserve(companyId, "a")).toEqual({ status: "reserved" });
});

it("logs each real change once", async () => {
  await pauseSwitch.pause(companyId);
  await pauseSwitch.pause(companyId);
  expect(await pauseSwitch.isPaused(companyId)).toBe(true);
  await pauseSwitch.resume(companyId);
  await pauseSwitch.pause(companyId);
  expect((await log()).map(({ event }) => event)).toEqual([
    "company.paused",
    "company.resumed",
    "company.paused",
  ]);
});

it("logs every read of an app without its content, and allows none while paused", async () => {
  const gate = createReadGate(database.db);
  await gate.admit(companyId, { app: "gmail", action: "search", runId: "run" });
  await gate.admit(companyId, { app: "gmail", action: "search" });
  await pauseSwitch.pause(companyId);
  await expect(gate.admit(companyId, { app: "gmail", action: "search" })).rejects.toThrow(
    PausedError,
  );
  const reads = (await log()).filter(({ event }) => event === "app.read");
  expect(reads.map(({ detail }) => detail)).toEqual([
    { app: "gmail", action: "search", runId: "run" },
    { app: "gmail", action: "search" },
  ]);
});
