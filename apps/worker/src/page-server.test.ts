import { request } from "node:http";
import { createIdeas, createRepeatingWork, type Ideas, type RepeatingWork } from "@nilobot/agent";
import type { CompanyId, IdeaAction } from "@nilobot/core";
import { companies } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { createGate, createPauseSwitch } from "@nilobot/policy";
import { afterAll, afterEach, beforeAll, beforeEach, expect, it } from "vitest";
import { actionHandlers } from "./actions.js";
import { startPage, type Page, type PageState } from "./page-server.js";

let database: TestDatabase;
let ideas: Ideas;
let repeating: RepeatingWork;
let companyId: CompanyId;
let page: Page;

beforeAll(async () => {
  database = await createTestDatabase();
  ideas = createIdeas(database.db);
  repeating = createRepeatingWork(database.db);
});
afterAll(() => database.close());
const open = async (isMadeUp = true) => {
  const gate = createGate(database.db, actionHandlers(database.db, { env: {}, isMadeUp }));
  return startPage({
    port: 0,
    company: { id: companyId, name: "Shop" },
    ideas,
    repeating,
    gate,
    pauseSwitch: createPauseSwitch(database.db),
  });
};
beforeEach(async () => {
  const [company] = await database.admin.insert(companies).values({ name: "Shop" }).returning();
  companyId = company!.id;
  page = await open();
});
afterEach(() => page.stop());

const call = (method: string, path: string, headers: Record<string, string> = {}) =>
  new Promise<{ status: number; headers: Record<string, unknown>; text: string }>(
    (resolve, reject) => {
      const sent = request(new URL(path, page.url), { method, headers }, (response) => {
        let text = "";
        response.setEncoding("utf8").on("data", (part: string) => (text += part));
        response.on("end", () =>
          resolve({ status: response.statusCode!, headers: response.headers, text }),
        );
      });
      sent.on("error", reject).end();
    },
  );
const post = (path: string) => call("POST", path, { origin: new URL(page.url).origin });
const state = async () => JSON.parse((await call("GET", "/api/state")).text) as PageState;
const EMAIL: IdeaAction = { kind: "email_draft", to: "a@b.example", subject: "Hi", body: "Hello" };
const suggest = (topic: string, action: IdeaAction = EMAIL) =>
  ideas.suggest(companyId, { topic, noticed: topic, evidence: "e", why: "w", action });

it("shows the oldest idea, and how many come after it", async () => {
  expect(await state()).toMatchObject({ company: "Shop", idea: null, more: 0, answered: [] });
  await suggest("first");
  await suggest("second");
  expect(await state()).toMatchObject({ idea: { noticed: "first", action: EMAIL }, more: 1 });
});

it("does it on a yes, and shows the proof", async () => {
  await suggest("first");
  const { idea } = await state();
  const answer = await post(`/api/ideas/${idea!.id}/yes`);
  expect(JSON.parse(answer.text)).toMatchObject({ status: "done", proof: { where: "outbox" } });
  expect(await state()).toMatchObject({
    idea: null,
    answered: [{ noticed: "first", status: "done", proof: { where: "outbox" } }],
  });
  expect(JSON.parse((await post(`/api/ideas/${idea!.id}/yes`)).text)).toEqual({
    status: "answered",
  });
});

it("drops it on a no", async () => {
  await suggest("first");
  await post(`/api/ideas/${(await state()).idea!.id}/no`);
  expect(await state()).toMatchObject({ idea: null, answered: [{ status: "declined" }] });
});

it("says what is missing, and keeps the idea open", async () => {
  await page.stop();
  page = await open(false);
  await suggest("first");
  const answer = await post(`/api/ideas/${(await state()).idea!.id}/yes`);
  expect(JSON.parse(answer.text)).toMatchObject({ status: "blocked" });
  expect(await state()).toMatchObject({ idea: { noticed: "first" }, answered: [] });
});

it("starts, pauses and resumes repeating work", async () => {
  await suggest("again", { kind: "repeat", work: "unanswered_customers" });
  await post(`/api/ideas/${(await state()).idea!.id}/yes`);
  const [work] = (await state()).repeating;
  expect(work).toMatchObject({ kind: "unanswered_customers", status: "active" });
  await post(`/api/repeating/${work!.id}/pause`);
  expect((await state()).repeating).toMatchObject([{ status: "paused" }]);
  await post(`/api/repeating/${work!.id}/resume`);
  expect((await state()).repeating).toMatchObject([{ status: "active" }]);
});

it("pauses everything and switches it on again", async () => {
  await suggest("first");
  expect(await state()).toMatchObject({ isPaused: false });
  await post("/api/pause");
  const { idea, isPaused } = await state();
  expect(isPaused).toBe(true);
  expect(JSON.parse((await post(`/api/ideas/${idea!.id}/yes`)).text)).toMatchObject({
    status: "blocked",
  });
  await post("/api/resume");
  expect(await state()).toMatchObject({ isPaused: false, idea: { noticed: "first" } });
});

it("refuses other websites, which can reach this computer through the owner's browser", async () => {
  await suggest("first");
  const yes = `/api/ideas/${(await state()).idea!.id}/yes`;
  expect((await call("POST", yes)).status).toBe(403);
  expect((await call("POST", yes, { origin: "https://evil.example" })).status).toBe(403);
  // A website that points its own name at this computer.
  expect((await call("GET", "/api/state", { host: "evil.example" })).status).toBe(403);
  expect((await call("GET", yes)).status).toBe(404);
  const local = `localhost:${new URL(page.url).port}`;
  expect((await call("GET", "/api/state", { host: local })).status).toBe(200);
  expect((await state()).idea).not.toBeNull();
});

it("serves only its own files, and cannot be put inside another page", async () => {
  const { status, headers, text } = await call("GET", "/");
  expect(status).toBe(200);
  expect(text).toContain("<title>");
  expect(headers["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect((await call("GET", "/page.js")).status).toBe(200);
  expect((await call("GET", "/page.css")).status).toBe(200);
  for (const path of ["/../package.json", "/%2e%2e/package.json", "/.env", "/api/ideas/x/yes"]) {
    expect((await call("GET", path)).status).toBe(404);
  }
  expect((await post("/api/ideas/not-an-id/yes")).status).toBe(404);
});
