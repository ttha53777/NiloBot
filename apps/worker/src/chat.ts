// Talks to NiloBot from the command line: pnpm chat "Ada's Shop", or pnpm chat example.com
// The worker does the work, so it has to be running in another terminal.
import { createInterface } from "node:readline";
import { followThread, postMessage, readHistory, startThread } from "@nilobot/agent";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { findOrAddCompany } from "./company.js";

const NO_WORKER_MS = 8_000;

const company = process.argv[2]?.trim();
const databaseUrl = process.env["DATABASE_URL"];
if (!company || !databaseUrl) {
  console.error(
    company
      ? "DATABASE_URL is not set. Copy .env.example to .env."
      : 'Usage: pnpm chat "Company name", or pnpm chat example.com',
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const database = connect(databaseUrl);
const { db } = database;
const thread = await startThread(db, await findOrAddCompany(db, company));

let shown = ""; // The reply so far, as printed.
let waiting = false;
let noWorker: NodeJS.Timeout | undefined;
let inputEnded = false;

const live = await followThread(databaseUrl, thread.threadId, (event) => {
  clearTimeout(noWorker);
  switch (event.type) {
    case "thinking":
      if (shown) process.stdout.write("\n");
      shown = "";
      break;
    case "text":
      process.stdout.write(event.text);
      shown += event.text;
      break;
    case "working":
      if (shown) process.stdout.write("\n");
      shown = "";
      console.log(`  ... ${event.activity}`);
      break;
    case "finished":
      void finish();
  }
});

/** The saved reply is the real one. Print it if the live version missed something. */
async function finish(): Promise<void> {
  const last = (await readHistory(db, thread)).at(-1);
  if (last?.role === "assistant" && last.text !== shown) {
    // What was added at the end comes on its own, so the reply is not printed twice.
    const isLonger = shown && last.text.startsWith(shown);
    process.stdout.write(
      isLonger ? last.text.slice(shown.length) : shown ? `\n${last.text}` : last.text,
    );
  }
  shown = "";
  waiting = false;
  process.stdout.write("\n\n");
  if (inputEnded) await close();
  else input.prompt();
}

async function close(): Promise<void> {
  await live.close();
  await database.close();
}

const input = createInterface({ input: process.stdin, output: process.stdout, prompt: "> " });
input.on("line", (line) => {
  const text = line.trim();
  if (!text) return input.prompt();
  waiting = true;
  clearTimeout(noWorker);
  noWorker = setTimeout(
    () => console.log("Nothing is happening yet. Is `pnpm worker` running?"),
    NO_WORKER_MS,
  );
  postMessage(db, thread, text).catch((error: unknown) => {
    console.error("Your message was not sent:", error);
  });
});
input.on("close", () => {
  inputEnded = true;
  // With piped input, stay for the answer. Ctrl+C or Ctrl+D while idle leaves right away.
  if (!waiting || process.stdin.isTTY) void close().then(() => process.exit(0));
});
input.prompt();
