// A real worker process for the crash test, with a pretend model. It logs every model and tool
// call, and kills itself during the one named in CRASH_IN.
import { appendFileSync } from "node:fs";
import { connect } from "@nilobot/db";
import { createInference } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import { createBudget } from "@nilobot/policy";
import { startRuntime } from "@nilobot/runtime";
import { z } from "zod";
import { createAgentRun, createToolbox, defineTool, startDispatcher } from "../index.js";

const [databaseUrl, adminUrl, logFile] = process.argv.slice(2);
if (!databaseUrl || !adminUrl || !logFile) throw new Error("Missing arguments");

const reach = (moment: string) => {
  appendFileSync(logFile, `${moment}\n`);
  if (process.env["CRASH_IN"] === moment) process.kill(process.pid, "SIGKILL");
};
const route = {
  baseUrl: "",
  model: "pretend",
  contextTokens: 100_000,
  maxPrice: { input: 1, output: 1 },
};
const { db } = connect(databaseUrl);
const agentRun = createAgentRun({
  db,
  memory: createMemory(db),
  situation: () => Promise.resolve(""),
  inference: createInference({
    budget: createBudget(db),
    routes: { reasoning: route, fast: route },
    adapter: ({ messages }) => {
      const done = messages.at(-1)!.role === "tool";
      reach(done ? "answer" : "plan");
      const call = (id: string) => ({ id, name: "work", arguments: JSON.stringify({ id }) });
      return Promise.resolve({
        text: done ? "All done" : "",
        toolCalls: done ? [] : [call("first"), call("second")],
        inputTokens: 1,
        cachedInputTokens: 0,
        outputTokens: 1,
        cost: 0.01,
        firstOutputMs: 1,
      });
    },
  }),
  toolbox: createToolbox([
    defineTool({
      name: "work",
      description: "Works",
      input: z.object({ id: z.string() }),
      effect: "internal",
      activity: "Working",
      run: ({ id }) => Promise.resolve(reach(id)),
    }),
  ]),
});
const runtime = await startRuntime({ databaseUrl: adminUrl, workflows: [agentRun] });
await startDispatcher({ db, databaseUrl, runtime, agentRun });
