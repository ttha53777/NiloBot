// Disconnects an app and forgets everything from it: pnpm disconnect gmail "Company name"
import { connect, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";

const [app, company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if (app !== "gmail" || !company || !databaseUrl) {
  console.error('Usage: pnpm disconnect gmail "Company name"');
  process.exit(1);
}

await migrateDatabase(databaseUrl);
const database = connect(databaseUrl);
try {
  const { connections, google } = openApps(database.db, process.env);
  const connected = await connections.list(await findOrAddCompany(database.db, company), app);
  if (connected.length === 0) console.log(`Gmail is not connected for ${company}.`);
  for (const connection of connected) {
    let cancelled = true;
    try {
      const secret = await connections.secret(connection);
      if (secret !== null) await google.revoke(secret);
    } catch (error) {
      cancelled = false;
      console.error(error instanceof Error ? error.message : error);
    }
    // Always forget it here, even if Google could not be reached.
    await connections.remove(connection);
    console.log(
      cancelled
        ? `Disconnected ${connection.account}.`
        : `Removed ${connection.account} here. Also remove NiloBot at https://myaccount.google.com/connections`,
    );
  }
} finally {
  await database.close();
}
