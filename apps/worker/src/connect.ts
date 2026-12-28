// Connects a Google app: pnpm connect gmail "Company name"
//
// Only for the founder's own accounts on this computer (ADR-0010).
import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import { consentText, googleApps, isGoogleApp, switchedOnApps } from "@nilobot/capabilities";
import { connect, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";

const PATIENCE_MS = 5 * 60_000;
const CHECK_EVERY_MS = 2_000;

const [app = "", company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
if (!isGoogleApp(app) || !switchedOnApps.includes(app) || !company || !databaseUrl) {
  console.error(
    databaseUrl
      ? `Usage: pnpm connect <app> "Company name"\nApps: ${switchedOnApps.join(", ")}`
      : "DATABASE_URL is not set. Copy .env.example to .env.",
  );
  process.exit(1);
}

await migrateDatabase(databaseUrl);
const database = connect(databaseUrl);
try {
  const apps = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);

  console.log(`\n${consentText(app)}\n`);
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question("Type yes to continue: ");
  input.close();
  if (answer.trim().toLowerCase() !== "yes") {
    console.log("Nothing was connected.");
  } else {
    const { url, accountId } = await apps.start(companyId, app);
    console.log(
      `\nSign in with Google in your browser. Do not send this link to anyone, because whoever opens it connects their account to ${company}:\n${url}\n`,
    );
    if (process.platform === "darwin") execFile("open", [url], () => undefined);
    const until = Date.now() + PATIENCE_MS;
    while (!(await apps.finishOnThisComputer(companyId, app, accountId))) {
      if (Date.now() > until) throw new Error("Nobody signed in. Try again.");
      await wait(CHECK_EVERY_MS);
    }
    console.log(`Connected ${googleApps[app].label}.`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
