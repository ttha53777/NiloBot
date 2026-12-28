// Disconnects an app and forgets what came from it: pnpm disconnect gmail "Company name"
import { appToolNames, forgetConversationsThatUsed } from "@nilobot/agent";
import {
  appLabel,
  googleAppNames,
  isGoogleApp,
  isVendorApp,
  vendorAppNames,
} from "@nilobot/capabilities";
import { connect, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";

const [app = "", company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if ((!isGoogleApp(app) && !isVendorApp(app)) || !company || !databaseUrl) {
  console.error(
    `Usage: pnpm disconnect <app> "Company name"\nApps: ${[...googleAppNames, ...vendorAppNames].join(", ")}`,
  );
  process.exit(1);
}

await migrateDatabase(databaseUrl);
const database = connect(databaseUrl);
try {
  const apps = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);
  const label = appLabel(app);
  const done = isVendorApp(app)
    ? await apps.vendors.disconnect(companyId, app)
    : (await apps.google().disconnect(companyId, app)) && { cancelled: true };
  if (!done) {
    console.log(`${label} is not connected for ${company}.`);
  } else {
    const forgotten = await forgetConversationsThatUsed(database.db, companyId, appToolNames(app));
    console.log(`Disconnected ${label}, and deleted ${forgotten} conversations that used it.`);
    if (!done.cancelled) {
      console.log(`${label} may still list NiloBot. Remove it in your ${label} settings too.`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
