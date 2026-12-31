// Connects an app: pnpm connect gmail "Company name"
//
// Only for the founder's own accounts on this computer (ADR-0010 and ADR-0011).
import { execFile } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { setTimeout as wait } from "node:timers/promises";
import {
  appLabel,
  consentText,
  isGoogleApp,
  isVendorApp,
  switchedOnApps,
  vendorAppNames,
  vendorApps,
  vendorConsentText,
  type GoogleAppName,
  type VendorAppName,
} from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { openApps } from "./apps.js";
import { findOrAddCompany } from "./company.js";
import { restartOffice, usesHermes } from "./containers.js";
import { signInHere } from "./sign-in.js";

const PATIENCE_MS = 5 * 60_000;
const CHECK_EVERY_MS = 2_000;

const [app = "", company] = process.argv.slice(2);
const databaseUrl = process.env["DATABASE_URL"];
const canConnect = isVendorApp(app) || (isGoogleApp(app) && switchedOnApps.includes(app));
if (!canConnect || !company || !databaseUrl) {
  console.error(
    databaseUrl
      ? `Usage: pnpm connect <app> "Company name"\nApps: ${[...switchedOnApps, ...vendorAppNames].join(", ")}`
      : "DATABASE_URL is not set. Copy .env.example to .env.",
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const database = connect(databaseUrl);
try {
  const apps = openApps(database.db, process.env);
  const companyId = await findOrAddCompany(database.db, company);

  const connectGoogle = async (companyId: CompanyId, app: GoogleAppName) => {
    const google = apps.google();
    const { url, accountId } = await google.start(companyId, app);
    console.log(
      `\nSign in with Google in your browser. Do not send this link to anyone, because whoever opens it connects their account to ${company}:\n${url}\n`,
    );
    if (process.platform === "darwin") execFile("open", [url], () => undefined);
    const until = Date.now() + PATIENCE_MS;
    while (!(await google.finishOnThisComputer(companyId, app, accountId))) {
      if (Date.now() > until) throw new Error("Nobody signed in. Try again.");
      await wait(CHECK_EVERY_MS);
    }
  };

  const connectVendor = async (companyId: CompanyId, app: VendorAppName) => {
    const { label, signIn } = vendorApps[app];
    const login = await signInHere(label, signIn.host ?? "127.0.0.1", (redirectUri) =>
      apps.vendors.start(app, redirectUri),
    );
    await apps.vendors.save(companyId, app, login);
    await apps.leaveComposio(companyId, app);
    for (const problem of await apps.vendors.problems(companyId, app)) {
      console.warn(`${label} does not work the way we expect. ${problem}`);
    }
  };

  console.log(`\n${isVendorApp(app) ? vendorConsentText(app) : consentText(app)}\n`);
  const input = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await input.question("Type yes to continue: ");
  input.close();
  if (answer.trim().toLowerCase() !== "yes") {
    console.log("Nothing was connected.");
  } else {
    await (isVendorApp(app) ? connectVendor(companyId, app) : connectGoogle(companyId, app));
    console.log(`Connected ${appLabel(app)}.`);
    if (usesHermes(company, process.env)) {
      await restartOffice().catch(() =>
        console.warn(
          "Now restart Hermes yourself, so it can use it: docker compose restart office",
        ),
      );
    }
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await database.close();
}
