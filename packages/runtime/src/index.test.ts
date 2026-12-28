import { randomUUID } from "node:crypto";
import { parseCompanyId, type CompanyId } from "@nilobot/core";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { defineWorkflow, startRuntime, type Runtime } from "./index.js";

const calls: string[] = [];
const newCompany = (): CompanyId => parseCompanyId(randomUUID());

const flaky = defineWorkflow("flaky", async (ctx, failures: number) => {
  let attempts = 0;
  return ctx.step(
    "try",
    () => {
      attempts += 1;
      return attempts <= failures ? Promise.reject(new Error("outage")) : Promise.resolve(attempts);
    },
    { maxAttempts: 2 },
  );
});
const approval = defineWorkflow("approval", (ctx, timeoutMs: number) =>
  ctx.waitForSignal<string>("answer", { timeoutMs }),
);
const record = defineWorkflow("record", async (ctx, label: string) => {
  await ctx.sleep(10);
  await ctx.step("record", () => {
    calls.push(`${ctx.companyId} ${label}`);
    return Promise.resolve();
  });
});

let database: TestDatabase;
let runtime: Runtime;
beforeAll(async () => {
  database = await createTestDatabase();
  runtime = await startRuntime({
    databaseUrl: database.url,
    workflows: [flaky, approval, record],
    schedulePollMs: 200,
  });
}, 30_000);
afterAll(async () => {
  await runtime.stop();
  await database.close();
});

it("retries a failing step, then gives up", async () => {
  const companyId = newCompany();
  const recovers = await runtime.start(flaky, { companyId, key: "1", input: 1 });
  expect(await runtime.result(recovers)).toBe(2);
  const fails = await runtime.start(flaky, { companyId, key: "2", input: 9 });
  await expect(runtime.result(fails)).rejects.toThrow();
}, 15_000);

it("runs once per company and key", async () => {
  const [a, b] = [newCompany(), newCompany()];
  for (const companyId of [a, a, b]) {
    await runtime.result(await runtime.start(record, { companyId, key: "same", input: "once" }));
  }
  expect(calls.filter((call) => call.endsWith("once"))).toEqual([`${a} once`, `${b} once`]);
});

it("delivers a signal, and returns null when none arrives", async () => {
  const companyId = newCompany();
  const answered = await runtime.start(approval, { companyId, key: "1", input: 20_000 });
  await runtime.signal(answered, "answer", "yes");
  expect(await runtime.result(answered)).toBe("yes");
  const ignored = await runtime.start(approval, { companyId, key: "2", input: 100 });
  expect(await runtime.result(ignored)).toBeNull();
}, 15_000);

it("does not let one company touch another's run", async () => {
  const run = await runtime.start(approval, { companyId: newCompany(), key: "1", input: 60_000 });
  const stolen = { ...run, companyId: newCompany() };
  await expect(runtime.signal(stolen, "answer", "yes")).rejects.toThrow("Run not found");
  await expect(runtime.result(stolen)).rejects.toThrow("Run not found");
  await expect(runtime.cancel(stolen)).rejects.toThrow("Run not found");
  await runtime.cancel(run);
  await expect(runtime.result(run)).rejects.toThrow();
}, 15_000);

it("runs schedules for each company until removed", async () => {
  const [a, b] = [newCompany(), newCompany()];
  const every = { name: "tick", cron: "* * * * * *" };
  await runtime.schedule(record, { companyId: a, ...every, input: "tick" });
  await runtime.schedule(record, { companyId: b, ...every, input: "tick" });
  const ticks = (companyId: CompanyId) => calls.filter((call) => call === `${companyId} tick`);
  await vi.waitFor(
    () => {
      expect(ticks(a).length).toBeGreaterThan(1);
      expect(ticks(b).length).toBeGreaterThan(1);
    },
    { timeout: 15_000 },
  );

  await runtime.unschedule({ companyId: a, name: every.name });
  await new Promise((resolve) => setTimeout(resolve, 1500)); // Let a tick in progress finish.
  const [stopped, running] = [ticks(a).length, ticks(b).length];
  await vi.waitFor(() => expect(ticks(b).length).toBeGreaterThan(running + 1), { timeout: 10_000 });
  expect(ticks(a)).toHaveLength(stopped);
}, 40_000);
