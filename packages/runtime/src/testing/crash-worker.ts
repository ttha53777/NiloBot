// A real worker process for the crash test. Each step appends its name and idempotency key to
// a log file, standing in for a side effect in an outside service.
import { appendFile } from "node:fs/promises";
import { parseCompanyId } from "@nilobot/core";
import { defineWorkflow, startRuntime } from "../index.js";

const [databaseUrl, logFile, company] = process.argv.slice(2);
if (!databaseUrl || !logFile || !company) throw new Error("Missing arguments");

const log = (name: string, key: string) => appendFile(logFile, `${name} ${key}\n`);

const sendEmail = defineWorkflow("send-email", async (ctx, lead: string) => {
  await ctx.step("draft", ({ idempotencyKey }) => log("draft", idempotencyKey));
  const approved = await ctx.waitForSignal<boolean>("approval", { timeoutMs: 60_000 });
  if (!approved) return "declined";
  await ctx.step("send", async ({ idempotencyKey }) => {
    await log("send", idempotencyKey);
    // The worst moment to crash: the effect happened, but the step is not saved yet.
    if (process.env["CRASH_IN_SEND"]) process.kill(process.pid, "SIGKILL");
  });
  return `sent to ${lead}`;
});

const workflows = [sendEmail];
if (process.env["NEW_DEPLOY"]) workflows.push(defineWorkflow("added", () => Promise.resolve("")));

const runtime = await startRuntime({ databaseUrl, workflows });
const companyId = parseCompanyId(company);
// Only the first process starts the run. Later ones have to recover it by themselves.
const run = process.env["START"]
  ? await runtime.start(sendEmail, { companyId, key: "lead-1", input: "Ada" })
  : { companyId, workflowId: `${companyId}:send-email:lead-1` };
if (process.env["APPROVE"]) await runtime.signal(run, "approval", true, { key: "approve" });
console.log(`result: ${await runtime.result<string>(run)}`);
await runtime.stop();
