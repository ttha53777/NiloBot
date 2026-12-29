import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  companyFactsTool,
  connectedAppTools,
  createHermesClient,
  createIdeas,
  createToolbox,
  describeSituation,
  ideaTools,
  onlyRunningRun,
  remember,
  researchTool,
  startToolServer,
} from "@nilobot/agent";
import { appLabel, startPublicProxy } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { connections, type Db } from "@nilobot/db";
import { hermesRoute, startModelServer, type ModelRoute } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import type { Budget } from "@nilobot/policy";
import { eq } from "drizzle-orm";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";
import { recordNames, usesDemo } from "./demo.js";

/** Where `HERMES_FILES` counts from, as in docker-compose.yml. */
const root = fileURLToPath(new URL("../../../", import.meta.url));
const OFFICE_URL = "http://127.0.0.1:8642";
const RESEARCHER_URL = "http://127.0.0.1:8643";
// Also in config/hermes.
const MODEL_PORT = 8650;
const TOOLS_PORT = 8651;
const INTERNET_PORT = 8652;

/**
 * Connects to the Hermes of the company in HERMES_COMPANY: an office with its private data and a
 * researcher with internet (ADR-0012). They may never serve a second company.
 */
export async function openHermes(
  db: Db,
  {
    budget,
    privateRoute,
    env,
    alwaysPaid = false,
  }: {
    budget: Budget;
    privateRoute: ModelRoute;
    env: NodeJS.ProcessEnv;
    /** Uses the paid model for the made-up restaurant too. */
    alwaysPaid?: boolean;
  },
) {
  const company = env["HERMES_COMPANY"]?.trim();
  const officeKey = env["HERMES_OFFICE_KEY"] ?? "";
  const hermes = createHermesClient({ url: OFFICE_URL, key: officeKey });
  if (!company) {
    return {
      hermes,
      companyId: undefined,
      routeFor: () => Promise.resolve(privateRoute),
      overCapSince: () => false,
      situation: () => Promise.resolve(""),
      stop: () => Promise.resolve(),
    };
  }

  const researcherKey = env["HERMES_RESEARCHER_KEY"] ?? "";
  if (!officeKey || !researcherKey || officeKey === researcherKey) {
    throw new Error(
      "Set HERMES_OFFICE_KEY and HERMES_RESEARCHER_KEY to two different keys. See .env.example.",
    );
  }
  const companyId = await findOrAddCompany(db, company);
  const usesFree = usesDemo(env) && !alwaysPaid;
  const freeRoute = hermesRoute(env);
  /** The free model's host may keep what it reads, so it only gets the made-up restaurant. */
  const routeFor = async (id: CompanyId) => {
    if (!usesFree) return privateRoute;
    const connected = await db.forCompany(id, (tx) =>
      tx.$count(connections, eq(connections.companyId, id)),
    );
    return connected > 0 ? privateRoute : freeRoute;
  };

  const memory = createMemory(db);
  const researcher = createHermesClient({ url: RESEARCHER_URL, key: researcherKey });
  const readApps = Boolean(env["ENCRYPTION_KEY"]) && privateRoute.privateDataAllowed;
  if (!readApps) console.warn("Hermes gets no connected apps: see ENCRYPTION_KEY and the model.");
  const apps = readApps ? openApps(db, env).all : null;
  const files = env["HERMES_FILES"];
  /** Read again for every run, because apps and files come and go. */
  const situation = async (id: CompanyId) =>
    describeSituation({
      apps: ((await apps?.connected(id)) ?? []).map(appLabel),
      records: files ? await recordNames(resolve(root, files)) : [],
      recordsAt: "in /opt/business",
    });
  const toolbox = createToolbox([
    companyFactsTool(memory),
    remember(memory),
    ...ideaTools(createIdeas(db)),
    researchTool({ db, researcher }),
    ...(apps ? connectedAppTools(apps, { openTasks: false }) : []),
  ]);

  const office = { companyId, key: officeKey };
  const clients = [office, { companyId, key: researcherKey }];
  const models = await startModelServer({
    budget,
    routeFor,
    runFor: (id) => onlyRunningRun(db, id),
    clients,
    port: MODEL_PORT,
  });
  // Only for the office: the researcher must not get at private data.
  const tools = await startToolServer({ toolbox, clients: [office], port: TOOLS_PORT });
  const internet = await startPublicProxy({ port: INTERNET_PORT });
  return {
    hermes,
    companyId,
    routeFor,
    situation,
    overCapSince: (id: CompanyId, since: number) => models.overCapSince(id, since),
    stop: async () => {
      await Promise.all([models.stop(), tools.stop(), internet.stop()]);
    },
  };
}
