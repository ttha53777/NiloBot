// Asks our own loop and Hermes the same question about the made-up restaurant, on the same paid model:
// pnpm compare, pnpm compare 1 for one run each, or pnpm compare 5 own for our loop alone. Every run gets a new company, a spending cap of its
// own and, for Hermes, new containers, so no run knows about another. Stop `pnpm worker` and the usual
// Hermes containers first, because the ports are the same.
import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createAgentRun,
  createHermesClient,
  createHermesRun,
  createIdeas,
  createToolbox,
  describeSituation,
  ideaTools,
  postMessage,
  readHistory,
  recordsTool,
  remember,
  startThread,
  websiteTools,
  type AgentRunInput,
} from "@nilobot/agent";
import type { CompanyId } from "@nilobot/core";
import {
  agentMessages,
  agentRuns,
  companies,
  connect,
  databaseUrls,
  ideas,
  migrateDatabase,
  spendEntries,
} from "@nilobot/db";
import { createInference, routesFromEnv } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import { createBudget } from "@nilobot/policy";
import { startRuntime, type Workflow } from "@nilobot/runtime";
import { asc, eq, ne, and } from "drizzle-orm";
import { demoFolder, recordNames, writeDemo } from "./demo.js";
import { openHermes } from "./hermes.js";
import { score } from "./score.js";

const QUESTION = "What needs my attention today? If one thing clearly matters, save it as an idea.";
const CAP_PER_RUN_MICROS = 100_000; // Ten runs can never cost more than a dollar.
const STARTING_MS = 4 * 60_000;
const OFFICE = "http://127.0.0.1:8642";

const times = Number(process.argv[2] ?? 5);
if (!Number.isInteger(times) || times < 1 || times > 5) throw new Error("Choose 1 to 5 runs");
const withHermes = process.argv[3] !== "own";
const env: NodeJS.ProcessEnv = { ...process.env, HERMES_FILES: "./.data/demo" };
const root = fileURLToPath(new URL("../../../", import.meta.url));
const run = promisify(execFile);
const compose = (...args: string[]) =>
  run("docker", ["compose", "-p", "nilobot-compare", "--profile", "hermes", ...args], {
    cwd: root,
    env,
    timeout: STARTING_MS,
  });

interface Result {
  engine: string;
  status: string;
  failure: string | null;
  seconds: number;
  modelCalls: number;
  costMicros: number;
  found: string[];
  distractions: string[];
  reply: string;
  ideas: unknown[];
}

const urls = databaseUrls(env);
await migrateDatabase(urls);
await writeDemo();
const database = connect(urls.appUrl);
const { db } = database;
const owner = connect(urls.adminUrl); // Only to set the spending cap, which the app may not.
const routes = routesFromEnv(env);
const budget = createBudget(db);
const memory = createMemory(db);
const started = new Date().toISOString();

async function addCompany(engine: string, number: number): Promise<CompanyId> {
  const id = await db.findOrAddCompany({ name: `Olive & Ember (${engine} ${number}, ${started})` });
  await owner.db.forCompany(id, (tx) =>
    tx
      .update(companies)
      .set({ monthlySpendCapMicros: CAP_PER_RUN_MICROS })
      .where(eq(companies.id, id)),
  );
  return id;
}

const records = await recordNames(demoFolder);
const own = await Promise.all(
  Array.from({ length: times }, (_, index) => addCompany("own", index + 1)),
);
const agentRun = createAgentRun({
  db,
  memory,
  inference: createInference({ budget, routes }),
  toolbox: createToolbox([
    ...websiteTools(db),
    remember(memory),
    ...ideaTools(createIdeas(db)),
    recordsTool({ companyIds: own, folder: demoFolder }),
  ]),
  situation: () =>
    Promise.resolve(describeSituation({ apps: [], records, recordsAt: "with read_record" })),
});

let office: Awaited<ReturnType<typeof openHermes>> | undefined;
const current = () => {
  if (!office) throw new Error("Hermes is not running");
  return office;
};
const hermesRun = createHermesRun({
  db,
  hermes: createHermesClient({ url: OFFICE, key: env["HERMES_OFFICE_KEY"] ?? "" }),
  routeFor: (id) => current().routeFor(id),
  refusedSince: (id, since) => current().refusedSince(id, since),
  situation: (id) => current().situation(id),
});
const runtime = await startRuntime({
  databaseUrl: urls.adminUrl,
  workflows: [agentRun, hermesRun],
});

async function ask(
  engine: string,
  companyId: CompanyId,
  workflow: Workflow<AgentRunInput, unknown>,
): Promise<Omit<Result, "modelCalls" | "costMicros">> {
  const thread = await startThread(db, companyId);
  await postMessage(db, thread, QUESTION);
  const [message] = await db.forCompany(companyId, (tx) =>
    tx
      .select({ id: agentMessages.id })
      .from(agentMessages)
      .where(eq(agentMessages.threadId, thread.threadId)),
  );
  const input = { threadId: thread.threadId, messageId: message!.id };
  const began = Date.now();
  await runtime.result(await runtime.start(workflow, { companyId, key: message!.id, input }));
  const seconds = Math.round((Date.now() - began) / 1000);

  const reply = (await readHistory(db, thread)).at(-1)?.text ?? "";
  const saved = await db.forCompany(companyId, async (tx) => ({
    runs: await tx.select().from(agentRuns).where(eq(agentRuns.companyId, companyId)),
    ideas: await tx
      .select({
        topic: ideas.topic,
        noticed: ideas.noticed,
        evidence: ideas.evidence,
        why: ideas.why,
        action: ideas.action,
      })
      .from(ideas)
      .where(eq(ideas.companyId, companyId))
      .orderBy(asc(ideas.createdAt)),
  }));
  const { status, failure } = saved.runs[0]!;
  const answer = `${reply}\n${JSON.stringify(saved.ideas)}`;
  return { engine, status, failure, seconds, ...score(answer), reply, ideas: saved.ideas };
}

/** Everything the company spent, also what Hermes does after its reply. */
async function spending(companyId: CompanyId) {
  const entries = await db.forCompany(companyId, (tx) =>
    tx
      .select({ amount: spendEntries.amountMicros })
      .from(spendEntries)
      .where(and(eq(spendEntries.companyId, companyId), ne(spendEntries.status, "released"))),
  );
  const costMicros = entries.reduce((sum, { amount }) => sum + amount, 0);
  return { modelCalls: entries.length, costMicros };
}

async function askHermes(number: number): Promise<Result> {
  const companyId = await addCompany("hermes", number);
  const [company] = await db.forCompany(companyId, (tx) => tx.select().from(companies));
  office = await openHermes(db, {
    budget,
    privateRoute: routes.reasoning,
    env: { ...env, HERMES_COMPANY: company!.name },
    alwaysPaid: true,
  });
  try {
    await compose("up", "--detach", "office", "office-door", "researcher", "researcher-door");
    await untilReady();
    const answer = await ask("hermes", companyId, hermesRun);
    return { ...answer, ...(await spending(companyId)) };
  } finally {
    // Its own project, so this never touches the usual containers and what they remember.
    await compose("down", "--volumes", "--timeout", "5");
    await office.stop();
    office = undefined;
  }
}

async function untilReady(): Promise<void> {
  const deadline = Date.now() + STARTING_MS;
  while (Date.now() < deadline) {
    // Our own container, on this computer.
    // eslint-disable-next-line no-restricted-globals
    const response = await fetch(`${OFFICE}/health`, { signal: AbortSignal.timeout(2_000) }).catch(
      () => null,
    );
    if (response?.ok) return;
    await new Promise((resolve) => setTimeout(resolve, 1_000));
  }
  throw new Error("Hermes did not start");
}

const results: Result[] = [];
const report = (result: Result) => {
  results.push(result);
  const { engine, status, seconds, modelCalls, costMicros, found, distractions } = result;
  console.log(
    `${engine}: ${status}, ${found.length}/4 found, ${distractions.length}/4 distractions, ${result.ideas.length} idea(s), ${modelCalls} model calls, $${(costMicros / 1e6).toFixed(4)}, ${seconds}s`,
  );
};
try {
  // Hermes takes turns, because its ports and containers can exist only once.
  const outcomes = await Promise.allSettled([
    ...own.map(async (companyId) => {
      const answer = await ask("own", companyId, agentRun);
      report({ ...answer, ...(await spending(companyId)) });
    }),
    (async () => {
      for (let number = 1; withHermes && number <= times; number++) report(await askHermes(number));
    })(),
  ]);
  for (const outcome of outcomes) {
    if (outcome.status === "rejected") {
      console.error("A run could not be done:", outcome.reason);
      process.exitCode = 1;
    }
  }
} finally {
  const folder = join(root, ".data/comparison");
  await mkdir(folder, { recursive: true });
  const file = join(folder, `${started.replaceAll(":", "-")}.json`);
  const content = { model: routes.reasoning.model, question: QUESTION, results };
  await writeFile(file, JSON.stringify(content, null, 2));
  console.log(`Answers: ${file}`);
  await runtime.stop();
  await owner.close();
  await database.close();
}
