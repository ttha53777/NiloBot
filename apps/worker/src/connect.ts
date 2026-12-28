// Connects an app: pnpm connect gmail "Company name"
import type { Connection } from "@nilobot/capabilities";
import { connect, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";
import { signInWithGoogle } from "./sign-in.js";

const [app, company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if (app !== "gmail" || !company || !databaseUrl) {
  console.error(
    databaseUrl
      ? 'Usage: pnpm connect gmail "Company name"'
      : "DATABASE_URL is not set. Copy .env.example to .env.",
  );
  process.exit(1);
}

await migrateDatabase(databaseUrl);
const database = connect(databaseUrl);
try {
  const { connections, google, gmail } = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);
  const { account, refreshToken } = await signInWithGoogle(google);
  const connection: Connection = { companyId, app: "gmail", account };
  await connections.save(connection, refreshToken);
  console.log(`Connected ${account}. NiloBot can read this inbox, and nothing else.`);
  // Shows that it works, without showing any email.
  const recent = await gmail.search(connection, "newer_than:7d in:inbox", { limit: 50 });
  const count = recent.length === 50 ? "50 or more" : recent.length;
  console.log(`Conversations in the inbox from the last 7 days: ${count}`);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
