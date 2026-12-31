// Opens the owner's page on this computer: pnpm page "Company name"
import { execFile } from "node:child_process";
import { createIdeas, createRepeatingWork } from "@nilobot/agent";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { createGate, createPauseSwitch } from "@nilobot/policy";
import { actionHandlers } from "./actions.js";
import { findOrAddCompany } from "./company.js";
import { isDemoCompany } from "./demo.js";
import { startPage } from "./page-server.js";

const PORT = 4310;

const name = process.argv[2]?.trim();
const databaseUrl = process.env["DATABASE_URL"];
if (!name || !databaseUrl) {
  console.error(
    name
      ? "DATABASE_URL is not set. Copy .env.example to .env."
      : 'Usage: pnpm page "Company name"',
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const { db, close } = openDatabase(databaseUrl);
const id = await findOrAddCompany(db, name);
const ideas = createIdeas(db);
const isMadeUp = isDemoCompany(name, process.env);
const gate = createGate(db, actionHandlers(db, { env: process.env, isMadeUp }));

try {
  const page = await startPage({
    port: PORT,
    company: { id, name },
    ideas,
    repeating: createRepeatingWork(db),
    gate,
    pauseSwitch: createPauseSwitch(db),
  });
  // Cut off halfway last time. The page then says that it may have happened. Only after the port
  // is ours, so another open page is not in the middle of it.
  for (let idea; (idea = await ideas.next(id, "doing"));) await gate.giveUp(id, idea.id);
  console.log(`${name} is at ${page.url}\nOnly this computer can open it. Press Ctrl+C to stop.`);
  if (process.platform === "darwin" && process.stdout.isTTY) {
    execFile("open", [page.url], () => undefined);
  }
  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void page.stop().then(close));
  }
} catch (error) {
  const isTaken = (error as NodeJS.ErrnoException).code === "EADDRINUSE";
  console.error(isTaken ? `The page is already open: http://127.0.0.1:${PORT}/` : error);
  process.exitCode = 1;
  await close();
}

function openDatabase(url: string) {
  const database = connect(url);
  return { db: database.db, close: () => database.close() };
}
