// @nilobot/worker: does NiloBot's work in the background. Run only one at a time (ADR-0005).
import {
  createAgentRun,
  createHermesRun,
  connectedAppTools,
  createToolbox,
  remember,
  startDispatcher,
  websiteTools,
} from "@nilobot/agent";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { createInference, routesFromEnv } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import { createBudget } from "@nilobot/policy";
import { startRuntime } from "@nilobot/runtime";
import { openApps } from "./apps.js";
import { openHermes } from "./hermes.js";

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) throw new Error("DATABASE_URL is not set. See .env.example.");
const routes = routesFromEnv(process.env);

const urls = databaseUrls(process.env);
await migrateDatabase(urls);
const { db } = connect(databaseUrl);
const memory = createMemory(db);
/** Connected apps hold private data, so they need a model that keeps none of it. */
function appTools() {
  if (!process.env["ENCRYPTION_KEY"]) return [];
  if (!routes.reasoning.privateDataAllowed || !routes.fast.privateDataAllowed) {
    console.warn("Connected apps are off: this model's host may keep prompts.");
    return [];
  }
  return connectedAppTools(openApps(db, process.env).all);
}
const budget = createBudget(db);
const agentRun = createAgentRun({
  db,
  memory,
  inference: createInference({ budget, routes }),
  toolbox: createToolbox([...websiteTools(db), remember(memory), ...appTools()]),
});
const hermes = await openHermes(db, {
  budget,
  privateRoute: routes.reasoning,
  env: process.env,
});
// Always known to the runtime, so a run in progress can end after Hermes is switched off.
const hermesRun = createHermesRun({ db, ...hermes });
// The runtime makes and owns its own tables, which the app may not read.
const runtime = await startRuntime({
  databaseUrl: urls.adminUrl,
  workflows: [agentRun, hermesRun],
});
const dispatcher = await startDispatcher({
  db,
  databaseUrl,
  runtime,
  agentRun,
  hermes: hermes.companyId && { companyId: hermes.companyId, run: hermesRun },
});
console.log(`Worker started with ${routes.reasoning.model}`);
if (hermes.companyId) {
  const { model } = await hermes.routeFor(hermes.companyId);
  console.log(`${process.env["HERMES_COMPANY"]} uses Hermes with ${model}`);
}

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    dispatcher
      .stop()
      .then(() => runtime.stop())
      .then(() => hermes.stop())
      .then(
        () => process.exit(0),
        (error: unknown) => {
          console.error("Worker did not stop cleanly:", error);
          process.exit(1);
        },
      );
  });
}
