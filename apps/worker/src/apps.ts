import {
  createComposio,
  createConnections,
  createLinkedApps,
  createVault,
  googleAppNames,
  type GoogleAppName,
} from "@nilobot/capabilities";
import type { Db } from "@nilobot/db";

/** Everything needed to use connected apps, from the settings in .env. */
export function openApps(db: Db, env: NodeJS.ProcessEnv) {
  const apiKey = env["COMPOSIO_API_KEY"];
  if (!apiKey) throw new Error("Set COMPOSIO_API_KEY. See .env.example.");
  // Only for apps that Composio's Google sign-in does not cover.
  const authConfigs: Partial<Record<GoogleAppName, string>> = {};
  for (const app of googleAppNames) {
    const id = env[`COMPOSIO_AUTH_CONFIG_${app.toUpperCase()}`];
    if (id) authConfigs[app] = id;
  }
  const connections = createConnections(db, createVault(env["ENCRYPTION_KEY"]));
  const composio = createComposio(apiKey);
  return createLinkedApps({ composio, connections, authConfigs });
}
