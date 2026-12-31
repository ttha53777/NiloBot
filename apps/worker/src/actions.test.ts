import { createRepeatingWork } from "@nilobot/agent";
import { McpError, NotConnectedError, ReconnectError } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { companies, demoOutbox } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { NotDone } from "@nilobot/policy";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { actionHandlers, gmailHandler } from "./actions.js";

const COMPANY = "00000000-0000-4000-8000-00000000000a" as CompanyId;
const DRAFT = { to: "a@b.example", subject: "Hi", body: "Hello" };
const EMAIL = { kind: "email_draft" as const, ...DRAFT };

describe("Gmail", () => {
  const gmail = (answer: () => Promise<{ id: string }>, connected = true) =>
    gmailHandler({ canDraftEmail: () => Promise.resolve(connected), draftEmail: answer });
  const fails = (error: Error) => gmail(() => Promise.reject(error)).perform(COMPANY, EMAIL, "k");

  it("asks for a connection first, whether or not one is possible here", async () => {
    const never = () => Promise.reject(new Error("must not be called"));
    expect(await gmail(never, false).missing(COMPANY, EMAIL)).toMatch(/Connect it/);
    expect(await gmailHandler(null).missing(COMPANY, EMAIL)).toMatch(/Connect it/);
    expect(await gmail(never).missing(COMPANY, EMAIL)).toBeNull();
  });

  it("proves a draft with its ID", async () => {
    const handler = gmail(() => Promise.resolve({ id: "r-1" }));
    expect(await handler.perform(COMPANY, EMAIL, "k")).toEqual({ where: "gmail", id: "r-1" });
  });

  it("is certain that nothing happened only when it was refused", async () => {
    await expect(fails(new NotConnectedError("gone"))).rejects.toBeInstanceOf(NotDone);
    await expect(fails(new ReconnectError("gone"))).rejects.toBeInstanceOf(NotDone);
    await expect(fails(new McpError("bad request", 400))).rejects.toBeInstanceOf(NotDone);
    for (const error of [
      new McpError("server error", 502),
      new McpError("timed out", 408),
      new McpError("the tool failed"),
      new Error("connection lost"),
    ]) {
      await expect(fails(error)).rejects.not.toBeInstanceOf(NotDone);
    }
  });
});

describe("the made-up restaurant's outbox", () => {
  let database: TestDatabase;
  beforeAll(async () => {
    database = await createTestDatabase();
    await database.admin.insert(companies).values({ id: COMPANY, name: "Olive & Ember" });
  });
  afterAll(() => database.close());

  it("keeps one draft per idea, and proves it", async () => {
    const { email_draft } = actionHandlers(database.db, { env: {}, isMadeUp: true });
    expect(await email_draft.missing(COMPANY, EMAIL)).toBeNull();
    const first = await email_draft.perform(COMPANY, EMAIL, "idea:1");
    expect(await email_draft.perform(COMPANY, EMAIL, "idea:1")).toEqual(first);
    expect(await database.admin.select().from(demoOutbox)).toMatchObject([
      { id: first.id, ...DRAFT },
    ]);
  });

  it("switches repeating work on once, and proves it", async () => {
    const { repeat } = actionHandlers(database.db, { env: {}, isMadeUp: true });
    const action = { kind: "repeat", work: "unanswered_customers" } as const;
    const proof = await repeat.perform(COMPANY, action, "idea:2");
    expect(await repeat.perform(COMPANY, action, "idea:3")).toEqual(proof);
    expect(await createRepeatingWork(database.db).list(COMPANY)).toEqual([
      { id: proof.id, kind: "unanswered_customers", status: "active", gaveUpOn: [] },
    ]);
  });
});
