import {
  combineApps,
  createComposio,
  createConnections,
  createLinkedApps,
  createVault,
  createVendorApps,
  googleAppNames,
  type GoogleAppName,
  type VendorAppName,
} from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import { createReadGate } from "@nilobot/policy";

/** Everything needed to use connected apps, from the settings in .env. */
export function openApps(db: Db, env: NodeJS.ProcessEnv) {
  const connections = createConnections(db, createVault(env["ENCRYPTION_KEY"]));
  const id = env["GOOGLE_CLIENT_ID"];
  const secret = env["GOOGLE_CLIENT_SECRET"];
  const vendors = createVendorApps(connections, { google: id && secret ? { id, secret } : null });

  const apiKey = env["COMPOSIO_API_KEY"];
  // Only for apps that Composio's Google sign-in does not cover.
  const authConfigs: Partial<Record<GoogleAppName, string>> = {};
  for (const app of googleAppNames) {
    const id = env[`COMPOSIO_AUTH_CONFIG_${app.toUpperCase()}`];
    if (id) authConfigs[app] = id;
  }
  const google = apiKey
    ? createLinkedApps({ composio: createComposio(apiKey), connections, authConfigs })
    : null;
  return {
    vendors,
    all: combineApps(createReadGate(db), google, vendors),
    /**
     * Gmail and other Workspace apps used to go through Composio. Forgets such an old connection, and
     * returns whether there was one.
     */
    leaveComposio: (companyId: CompanyId, app: VendorAppName) =>
      google ? google.disconnect(companyId, app) : Promise.resolve(false),
    google() {
      if (!google) throw new Error("Set COMPOSIO_API_KEY. See .env.example.");
      return google;
    },
  };
}
