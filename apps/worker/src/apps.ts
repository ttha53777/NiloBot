import {
  createConnections,
  createGmail,
  createGoogleOAuth,
  createVault,
} from "@nilobot/capabilities";
import type { Db } from "@nilobot/db";

/** Everything needed to use connected apps, from the settings in .env. */
export function openApps(db: Db, env: NodeJS.ProcessEnv) {
  const id = env["GOOGLE_CLIENT_ID"];
  const secret = env["GOOGLE_CLIENT_SECRET"];
  if (!id || !secret) {
    throw new Error("Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. See .env.example.");
  }
  const connections = createConnections(db, createVault(env["ENCRYPTION_KEY"]));
  const google = createGoogleOAuth({ id, secret });
  return { connections, google, gmail: createGmail({ connections, google }) };
}
