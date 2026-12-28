import {
  companyFactsTool,
  createHermesClient,
  createIdeas,
  createToolbox,
  ideaTools,
  remember,
  startToolServer,
} from "@nilobot/agent";
import type { CompanyId } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import { hermesRoute, routesFromEnv, startModelServer } from "@nilobot/inference";
import { createMemory } from "@nilobot/memory";
import type { Budget } from "@nilobot/policy";
import { findOrAddCompany } from "./company.js";

const HERMES_URL = "http://127.0.0.1:8642";
/** Also in config/hermes/managed/config.yaml. */
const MODEL_PORT = 8650;
const TOOLS_PORT = 8651;

/**
 * Connects to the Hermes container of the company in HERMES_COMPANY (ADR-0012). There is one
 * container so far, and it may never serve a second company.
 */
export async function openHermes(db: Db, budget: Budget, env: NodeJS.ProcessEnv) {
  const company = env["HERMES_COMPANY"]?.trim();
  const key = env["HERMES_API_KEY"] ?? "";
  const hermes = createHermesClient({ url: HERMES_URL, key });
  if (!company) {
    return {
      hermes,
      companyId: undefined,
      route: routesFromEnv(env).reasoning,
      overCapSince: () => false,
      stop: () => Promise.resolve(),
    };
  }

  const modelKey = env["HERMES_MODEL_KEY"] ?? "";
  if (!key || !modelKey) {
    throw new Error("Set HERMES_API_KEY and HERMES_MODEL_KEY. See .env.example.");
  }
  const companyId: CompanyId = await findOrAddCompany(db, company);
  const route = hermesRoute(env);
  const clients = [{ companyId, key: modelKey }];
  const server = await startModelServer({ budget, route, clients, port: MODEL_PORT });
  const memory = createMemory(db);
  const toolbox = createToolbox([
    companyFactsTool(memory),
    remember(memory),
    ...ideaTools(createIdeas(db)),
  ]);
  const tools = await startToolServer({ toolbox, clients, port: TOOLS_PORT });
  return {
    hermes,
    companyId,
    route,
    overCapSince: (id: CompanyId, since: number) => server.overCapSince(id, since),
    stop: async () => {
      await Promise.all([server.stop(), tools.stop()]);
    },
  };
}
