import type { CompanyId, IdeaAction, Proof } from "@nilobot/core";
import { auditLog, companies, ideas } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createGate, NotDone, type Gate } from "./gate.js";
import { createPauseSwitch } from "./pause.js";

const EMAIL: IdeaAction = { kind: "email_draft", to: "a@b.example", subject: "Hi", body: "Hello" };

let database: TestDatabase;
let companyId: CompanyId;
let gate: Gate;
const missing = vi.fn<() => Promise<string | null>>();
const perform = vi.fn<() => Promise<Proof>>();

beforeAll(async () => {
  database = await createTestDatabase();
  gate = createGate(database.db, {
    email_draft: { missing, perform },
    repeat: { missing, perform },
  });
});
afterAll(() => database.close());
beforeEach(async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  missing.mockReset().mockResolvedValue(null);
  perform.mockReset().mockResolvedValue({ where: "outbox", id: "draft-1" });
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  companyId = company!.id;
});

const propose = async (action: IdeaAction = EMAIL) => {
  const text = { topic: "t", noticed: "n", evidence: "e", why: "w" };
  const [idea] = await database.admin
    .insert(ideas)
    .values({ companyId, ...text, action })
    .returning();
  return idea!.id;
};
const saved = async (id: string) => {
  const [idea] = await database.admin.select().from(ideas).where(eq(ideas.id, id));
  return idea!;
};
const log = async () => {
  const rows = await database.admin
    .select({ event: auditLog.event })
    .from(auditLog)
    .where(eq(auditLog.companyId, companyId))
    .orderBy(auditLog.createdAt);
  return rows.map(({ event }) => event);
};

it("is done only with proof, and keeps the proof", async () => {
  const id = await propose();
  const proof = { where: "outbox", id: "draft-1" };
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "done", proof });
  expect(await saved(id)).toMatchObject({ status: "done", proof });
  expect(await log()).toEqual(["action.started", "action.finished"]);
});

it("leaves the idea open when something is missing, so a later yes still works", async () => {
  const id = await propose();
  missing.mockResolvedValueOnce("Connect Gmail first.");
  expect(await gate.carryOut(companyId, id)).toEqual({
    status: "blocked",
    needs: "Connect Gmail first.",
  });
  expect(perform).not.toHaveBeenCalled();
  expect((await saved(id)).status).toBe("proposed");
  expect(await log()).toEqual([]);
  expect((await gate.carryOut(companyId, id)).status).toBe("done");
});

it("has failed only when it is certain that nothing happened", async () => {
  const id = await propose();
  perform.mockRejectedValueOnce(new NotDone("Gmail refused it"));
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "failed" });
  expect((await saved(id)).status).toBe("failed");
  expect(await log()).toEqual(["action.started", "action.failed"]);
});

it("does not know after any other error, and never tries again", async () => {
  const id = await propose();
  perform.mockRejectedValueOnce(new Error("The connection was lost"));
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "unknown" });
  expect((await saved(id)).status).toBe("unknown");
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "answered" });
  expect(perform).toHaveBeenCalledTimes(1);
  expect(await log()).toEqual(["action.started", "action.unknown"]);
});

it("acts once when the owner says yes twice at the same time", async () => {
  const id = await propose();
  const both = await Promise.all([gate.carryOut(companyId, id), gate.carryOut(companyId, id)]);
  expect(both.map(({ status }) => status).sort()).toEqual(["answered", "done"]);
  expect(perform).toHaveBeenCalledTimes(1);
});

it("ends as unknown after a crash halfway, and is not repeated", async () => {
  const id = await propose();
  await database.admin.update(ideas).set({ status: "doing" }).where(eq(ideas.id, id));
  await gate.giveUp(companyId, id);
  expect((await saved(id)).status).toBe("unknown");
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "answered" });
  expect(perform).not.toHaveBeenCalled();
});

it("leaves advice with the owner instead of calling it done", async () => {
  const id = await propose({ kind: "advice", text: "Call them" });
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "with-owner" });
  expect((await saved(id)).status).toBe("with_owner");
  expect(await log()).toEqual(["idea.accepted"]);
});

it("does nothing after a no, or for another company's idea", async () => {
  const id = await propose();
  const [other] = await database.admin.insert(companies).values({ name: "Other" }).returning();
  expect(await gate.carryOut(other!.id, id)).toEqual({ status: "answered" });
  await gate.decline(companyId, id);
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "answered" });
  expect(perform).not.toHaveBeenCalled();
});

it("does nothing while paused, also when the pause comes in between, and keeps the idea open", async () => {
  const pauseSwitch = createPauseSwitch(database.db);
  const id = await propose();
  await pauseSwitch.pause(companyId);
  expect((await gate.carryOut(companyId, id)).status).toBe("blocked");
  await pauseSwitch.resume(companyId);
  missing.mockImplementationOnce(async () => {
    await pauseSwitch.pause(companyId);
    return null;
  });
  expect((await gate.carryOut(companyId, id)).status).toBe("blocked");
  expect(perform).not.toHaveBeenCalled();
  await gate.decline(companyId, id); // Saying no is always possible.
  expect((await saved(id)).status).toBe("declined");
});

it("refuses a yes that comes too late, and logs that it ran out", async () => {
  const id = await propose();
  await database.admin
    .update(ideas)
    .set({ expiresAt: new Date(Date.now() - 60_000) })
    .where(eq(ideas.id, id));
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "expired" });
  expect(await gate.carryOut(companyId, id)).toEqual({ status: "expired" });
  expect(perform).not.toHaveBeenCalled();
  expect(await log()).toEqual(["idea.expired"]);
});
