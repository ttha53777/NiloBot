// Shows the work NiloBot repeats, and pauses or resumes it: pnpm repeating "Company name"
import { createInterface } from "node:readline/promises";
import { createRepeatingWork } from "@nilobot/agent";
import type { RepeatingKind } from "@nilobot/core";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { findOrAddCompany } from "./company.js";

const NAMES: Record<RepeatingKind, string> = {
  unanswered_customers: "Write a reply for people who got no answer",
};

const company = process.argv[2]?.trim();
const databaseUrl = process.env["DATABASE_URL"];
if (!company || !databaseUrl) {
  console.error(
    company
      ? "DATABASE_URL is not set. Copy .env.example to .env."
      : 'Usage: pnpm repeating "Company name"',
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const database = connect(databaseUrl);
const input = createInterface({ input: process.stdin, output: process.stdout });
try {
  const companyId = await findOrAddCompany(database.db, company);
  const repeating = createRepeatingWork(database.db);
  const all = await repeating.list(companyId);
  if (all.length === 0) console.log("I am not repeating anything for you.");
  for (const { id, kind, status } of all) {
    const isActive = status === "active";
    console.log(`\n${NAMES[kind]}: ${isActive ? "on" : "paused"}`);
    const word = isActive ? "pause" : "resume";
    const answer = await input.question(`Type ${word}, or press Enter to leave it: `);
    if (answer.trim().toLowerCase() !== word) continue;
    await (isActive ? repeating.pause(companyId, id) : repeating.resume(companyId, id));
    console.log(
      isActive
        ? "Paused. Replies I already suggested stay open."
        : "I am looking again from now on.",
    );
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  input.close();
  await database.close();
}
