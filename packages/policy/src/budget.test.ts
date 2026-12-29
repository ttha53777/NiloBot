import type { CompanyId } from "@nilobot/core";
import { companies, spendEntries } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createBudget, type Budget } from "./budget.js";

let database: TestDatabase;
let budget: Budget;
let companyId: CompanyId;

const addCompany = async (monthlySpendCapMicros: number): Promise<CompanyId> => {
  const [company] = await database.admin
    .insert(companies)
    .values({ name: "Shop", websiteUrl: "https://example.com", monthlySpendCapMicros })
    .returning();
  return company!.id;
};
const reserve = (key: string, maxMicros: number, company = companyId) =>
  budget.reserve({ companyId: company, key, purpose: "inference", maxMicros });

beforeAll(async () => {
  database = await createTestDatabase();
  budget = createBudget(database.db);
});
afterAll(() => database.close());
beforeEach(async () => {
  companyId = await addCompany(100);
});

it("allows spending up to the cap and no further", async () => {
  expect(await reserve("a", 60)).toEqual({ status: "reserved" });
  expect(await reserve("b", 41)).toEqual({ status: "over-cap", remainingMicros: 40 });
  expect(await reserve("c", 40)).toEqual({ status: "reserved" });
  expect(await reserve("d", 1)).toEqual({ status: "over-cap", remainingMicros: 0 });
});

it("never overspends when tasks reserve at the same time", async () => {
  const results = await Promise.all(Array.from({ length: 20 }, (_, i) => reserve(`k${i}`, 30)));
  expect(results.filter(({ status }) => status === "reserved")).toHaveLength(3);
});

it("counts the actual cost once settled, even above the estimate", async () => {
  await reserve("a", 60);
  await budget.settle({ companyId, key: "a" }, 10);
  expect(await reserve("b", 90)).toEqual({ status: "reserved" });
  await budget.settle({ companyId, key: "b" }, 95);
  expect(await reserve("c", 1)).toEqual({ status: "over-cap", remainingMicros: 0 });
});

it("can be repeated by a resumed step without counting twice", async () => {
  await reserve("a", 60);
  expect(await reserve("a", 60)).toEqual({ status: "reserved" });
  await budget.settle({ companyId, key: "a" }, 50);
  await budget.settle({ companyId, key: "a" }, 50);
  expect(await reserve("a", 60)).toEqual({ status: "already-settled" });
  expect(await reserve("b", 51)).toEqual({ status: "over-cap", remainingMicros: 50 });
});

it("gives released money back, and checks the cap if the key is used again", async () => {
  await reserve("a", 100);
  await budget.release({ companyId, key: "a" });
  await reserve("b", 70);
  expect(await reserve("a", 100)).toEqual({ status: "over-cap", remainingMicros: 30 });
  expect(await reserve("a", 30)).toEqual({ status: "reserved" });
});

it("starts fresh each month", async () => {
  await reserve("a", 100);
  await database.admin
    .update(spendEntries)
    .set({ createdAt: sql`date_trunc('month', now(), 'UTC') - interval '1 second'` });
  expect(await reserve("b", 100)).toEqual({ status: "reserved" });
});

it("keeps companies apart, even with the same key", async () => {
  const other = await addCompany(100);
  await reserve("a", 100);
  expect(await reserve("a", 100, other)).toEqual({ status: "reserved" });
  await budget.release({ companyId: other, key: "a" });
  expect(await reserve("b", 1)).toEqual({ status: "over-cap", remainingMicros: 0 });
});

it("rejects invalid amounts and settling what was never reserved", async () => {
  await expect(reserve("a", -1)).rejects.toThrow("non-negative");
  await expect(reserve("a", 0.5)).rejects.toThrow("whole");
  await expect(reserve("a", NaN)).rejects.toThrow("whole");
  await expect(budget.settle({ companyId, key: "a" }, 1)).rejects.toThrow("not reserved");
});

it("adds up what one run cost: settled at the real price, and open at the most it could be", async () => {
  const runId = "00000000-0000-4000-8000-000000000001";
  const charge = (key: string, maxMicros: number, run?: string) =>
    budget.reserve({ companyId, key, purpose: "inference", maxMicros, runId: run });
  await charge("a", 30, runId);
  await budget.settle({ companyId, key: "a" }, 10);
  await charge("b", 20, runId);
  await charge("c", 5, runId);
  await budget.release({ companyId, key: "c" });
  await charge("d", 7);
  expect(await budget.spentOn(companyId, runId)).toBe(30);
});
