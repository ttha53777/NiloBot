import { spawn } from "node:child_process";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { agentRuns, companies, spendEntries } from "@nilobot/db";
import { createTestDatabase } from "@nilobot/db/testing";
import { expect, it, vi } from "vitest";
import { postMessage, readHistory, startThread } from "./conversation.js";

// Uses build output, because a separate Node process cannot run the TypeScript source.
const script = fileURLToPath(new URL("../../dist/testing/crash-worker.js", import.meta.url));

it("finishes one answer after being killed while thinking, working and answering", async () => {
  const database = await createTestDatabase();
  const dir = await mkdtemp(join(tmpdir(), "nilobot-agent-crash-"));
  const logFile = join(dir, "calls.log");
  const startWorker = (crashIn = "") =>
    spawn(process.execPath, [script, database.url, database.adminUrl, logFile], {
      env: { ...process.env, CRASH_IN: crashIn },
      stdio: ["ignore", "inherit", "inherit"],
    });
  const { db } = database;
  const [company] = await database.admin
    .insert(companies)
    .values({ name: "Shop", websiteUrl: "shop.test" })
    .returning();
  const thread = await startThread(db, company!.id);
  await postMessage(db, thread, "Do two things");

  for (const moment of ["plan", "second", "answer"]) {
    const signal = await new Promise((resolve) =>
      startWorker(moment).on("close", (_code, killedBy) => resolve(killedBy)),
    );
    expect(signal).toBe("SIGKILL");
  }
  const worker = startWorker();
  await vi.waitFor(
    async () =>
      expect(await database.admin.select().from(agentRuns)).toMatchObject([{ status: "done" }]),
    { timeout: 20_000 },
  );
  worker.kill("SIGKILL");

  expect((await readHistory(db, thread)).map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "tool",
    "tool",
    "assistant",
  ]);
  // Only what was interrupted ran again. The finished plan and first tool did not.
  const calls = (await readFile(logFile, "utf8")).trim().split("\n");
  expect(calls).toEqual(["plan", "plan", "first", "second", "second", "answer", "answer"]);
  // The two interrupted model calls may have been charged, so their reservations still count.
  const statuses = (await database.admin.select().from(spendEntries))
    .map(({ status }) => status)
    .sort();
  expect(statuses).toEqual(["reserved", "reserved", "settled", "settled"]);

  await database.close();
  await rm(dir, { recursive: true });
}, 90_000);
