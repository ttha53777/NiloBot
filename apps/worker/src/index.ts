// @nilobot/worker: does NiloBot's work in the background. Run only one at a time (ADR-0005).
import {
  createAgentRun,
  createDailyReview,
  createHermesRun,
  createRepeatingCheck,
  connectedAppTools,
  createIdeas,
  createToolbox,
  describeSituation,
  ideaTools,
  recordsTool,
  remember,
  startDispatcher,
  websiteTools,
} from "@nilobot/agent";
import { appLabel } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { createInference, routesFromEnv } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import { createBudget } from "@nilobot/policy";
import { startRuntime } from "@nilobot/runtime";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";
import { DEMO_COMPANY, demoFolder, recordNames, usesDemo, writeDemo } from "./demo.js";
import { readDemoMail } from "./demo-mail.js";
import { openHermes } from "./hermes.js";

/** Early morning in the United States. */
const REVIEW_HOUR_UTC = 13;

/** Looking costs nothing until someone is found. */
const REPEATING_CRON = "*/15 * * * *";

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) throw new Error("DATABASE_URL is not set. See .env.example.");
const routes = routesFromEnv(process.env);

const urls = databaseUrls(process.env);
await migrateDatabase(urls);
const { db } = connect(databaseUrl);
const demoId = usesDemo(process.env) ? await findOrAddCompany(db, DEMO_COMPANY) : null;
if (demoId) await writeDemo();
const memory = createMemory(db);
/** Connected apps hold private data, so they need a model that keeps none of it. */
function readableApps() {
  if (!process.env["ENCRYPTION_KEY"]) return null;
  if (!routes.reasoning.privateDataAllowed || !routes.fast.privateDataAllowed) {
    console.warn("Connected apps are off: this model's host may keep prompts.");
    return null;
  }
  return openApps(db, process.env).all;
}
const apps = readableApps();
/** What a company has to work with. */
async function available(companyId: CompanyId) {
  const isDemo = companyId === demoId;
  if (isDemo) await writeDemo(); // Its dates count from today, and this may run for days.
  return {
    apps: ((await apps?.connected(companyId)) ?? []).map(appLabel),
    records: isDemo ? await recordNames(demoFolder) : [],
    recordsAt: "with read_record",
  };
}
const budget = createBudget(db);
const agentRun = createAgentRun({
  db,
  memory,
  inference: createInference({ budget, routes }),
  toolbox: createToolbox([
    ...websiteTools(db),
    remember(memory),
    ...ideaTools(createIdeas(db)),
    ...(demoId ? [recordsTool({ companyIds: [demoId], folder: demoFolder })] : []),
    ...(apps ? connectedAppTools(apps) : []),
  ]),
  situation: async (companyId) => describeSituation(await available(companyId)),
});
const review = createDailyReview({
  db,
  hasSomething: async (companyId) => {
    const { apps, records } = await available(companyId);
    return apps.length + records.length > 0;
  },
});
const repeating = createRepeatingCheck({
  db,
  // Only the made-up restaurant has a mailbox we may read by ourselves (see CLAUDE.md).
  async mailbox(companyId) {
    if (companyId !== demoId) return null;
    await writeDemo();
    return readDemoMail(demoFolder, new Date());
  },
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
  workflows: [agentRun, hermesRun, review, repeating],
});
const dispatcher = await startDispatcher({
  db,
  databaseUrl,
  runtime,
  agentRun,
  hermes: hermes.companyId && { companyId: hermes.companyId, run: hermesRun },
});
// Only the made-up restaurant for now. A real company gets its review when it signs up.
if (demoId) {
  const daily = { companyId: demoId, name: "daily-review", cron: `0 ${REVIEW_HOUR_UTC} * * *` };
  await runtime.schedule(review, { ...daily, input: null });
  // The computer may have been off at that hour. A second start on one day does nothing.
  if (new Date().getUTCHours() >= REVIEW_HOUR_UTC) {
    await runtime.start(review, { companyId: demoId, key: `catch-up:${Date.now()}`, input: null });
  }
  const often = { companyId: demoId, name: "repeating-check", cron: REPEATING_CRON };
  await runtime.schedule(repeating, { ...often, input: null });
  await runtime.start(repeating, { companyId: demoId, key: `now:${Date.now()}`, input: null });
}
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
