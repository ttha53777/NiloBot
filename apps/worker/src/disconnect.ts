// Disconnects a Google app and forgets what came from it: pnpm disconnect gmail "Company name"
import { forgetConversationsThatUsed, googleToolNames } from "@nilobot/agent";
import { googleAppNames, googleApps, isGoogleApp } from "@nilobot/capabilities";
import { connect, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";

const [app = "", company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if (!isGoogleApp(app) || !company || !databaseUrl) {
  console.error(`Usage: pnpm disconnect <app> "Company name"\nApps: ${googleAppNames.join(", ")}`);
  process.exit(1);
}

await migrateDatabase(databaseUrl);
const database = connect(databaseUrl);
try {
  const apps = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);
  const { label } = googleApps[app];
  if (!(await apps.disconnect(companyId, app))) {
    console.log(`${label} is not connected for ${company}.`);
  } else {
    const forgotten = await forgetConversationsThatUsed(
      database.db,
      companyId,
      googleToolNames[app],
    );
    console.log(`Disconnected ${label}, and deleted ${forgotten} conversations that used it.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
