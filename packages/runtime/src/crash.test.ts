import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { afterAll, beforeAll, expect, it, vi } from "vitest";

// Uses build output, because a separate Node process cannot run the TypeScript source.
const script = fileURLToPath(new URL("../dist/testing/crash-worker.js", import.meta.url));

let database: TestDatabase;
let dir: string;
beforeAll(async () => {
  database = await createTestDatabase();
  dir = await mkdtemp(join(tmpdir(), "nilobot-crash-"));
});
afterAll(async () => {
  await database.close();
  await rm(dir, { recursive: true });
});

it("resumes after being killed while waiting and in the middle of a step", async () => {
  const logFile = join(dir, "effects.log");
  const company = randomUUID();
  const effects = async () =>
    (await readFile(logFile, "utf8").catch(() => "")).split("\n").filter(Boolean);
  const startWorker = (env: NodeJS.ProcessEnv) => {
    const child = spawn(process.execPath, [script, database.adminUrl, logFile, company], {
      env: { ...process.env, ...env },
      stdio: ["ignore", "pipe", "inherit"],
    });
    let output = "";
    child.stdout.on("data", (chunk: Buffer) => (output += chunk.toString()));
    const exited = new Promise<{ signal: string | null; output: string }>((resolve) =>
      child.on("close", (_code, signal) => resolve({ signal, output })),
    );
    return { child, exited };
  };

  // 1. Killed while waiting for approval.
  const first = startWorker({ START: "1" });
  await vi.waitFor(async () => expect(await effects()).toHaveLength(1), { timeout: 20_000 });
  first.child.kill("SIGKILL");
  expect((await first.exited).signal).toBe("SIGKILL");

  // 2. Approved after restarting, then killed inside "send".
  const second = await startWorker({ APPROVE: "1", CRASH_IN_SEND: "1" }).exited;
  expect(second.signal).toBe("SIGKILL");

  // 3. Finishes without a new approval, even though a deploy added a workflow.
  const third = await startWorker({ NEW_DEPLOY: "1" }).exited;
  expect(third.output).toContain("result: sent to Ada");

  const [draft, ...sends] = await effects();
  expect(draft).toMatch(/^draft /);
  // "send" ran twice with one key, so an outside service can drop the duplicate.
  expect(sends).toHaveLength(2);
  expect(sends[0]).toMatch(/^send /);
  expect(sends[1]).toBe(sends[0]);
}, 60_000);
