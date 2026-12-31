// Disconnects an app and forgets what came from it: pnpm disconnect gmail "Company name"
import { appToolNames, forgetConversationsThatUsed, forgetHermesWork } from "@nilobot/agent";
import {
  appLabel,
  googleAppNames,
  isGoogleApp,
  isVendorApp,
  vendorAppNames,
} from "@nilobot/capabilities";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";
import { startHermes, usesHermes, wipeHermes } from "./containers.js";

const [app = "", company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if ((!isGoogleApp(app) && !isVendorApp(app)) || !company || !databaseUrl) {
  console.error(
    `Usage: pnpm disconnect <app> "Company name"\nApps: ${[...googleAppNames, ...vendorAppNames].join(", ")}`,
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const database = connect(databaseUrl);
try {
  const apps = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);
  const label = appLabel(app);
  const disconnect = async () => {
    const cancelled = { cancelled: true, keptFor: [] };
    if (!isVendorApp(app)) return (await apps.google().disconnect(companyId, app)) && cancelled;
    const wasOld = await apps.leaveComposio(companyId, app);
    return (await apps.vendors.disconnect(companyId, app)) ?? (wasOld && cancelled);
  };
  const done = await disconnect();
  // Also when it was not connected, so that this can be repeated if deleting failed halfway.
  if (usesHermes(company, process.env)) {
    await wipeHermes();
    await forgetHermesWork(database.db, companyId);
    await startHermes();
    console.log("Deleted all conversations and ideas, because they may hold something from it.");
  }
  if (!done) {
    console.log(`${label} is not connected for ${company}.`);
  } else {
    const forgotten = await forgetConversationsThatUsed(database.db, companyId, appToolNames(app));
    console.log(`Disconnected ${label}, and deleted ${forgotten} conversations that used it.`);
    if (done.keptFor.length > 0) {
      const others = done.keptFor.map(appLabel).join(", ");
      console.log(
        `Google cannot take back one app at a time, so its permission stays until you also disconnect ${others}. NiloBot deleted its own login for ${label}.`,
      );
    } else if (!done.cancelled) {
      console.log(`${label} may still list NiloBot. Remove it in your ${label} settings too.`);
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
