// Shows what NiloBot suggests, one idea at a time, and does it on a yes: pnpm ideas "Company name"
import { createInterface } from "node:readline/promises";
import { createIdeas, type Idea } from "@nilobot/agent";
import type { IdeaAction, Proof } from "@nilobot/core";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { createGate, type Outcome } from "@nilobot/policy";
import { actionHandlers } from "./actions.js";
import { findOrAddCompany } from "./company.js";
import { isDemoCompany } from "./demo.js";

const company = process.argv[2]?.trim();
const databaseUrl = process.env["DATABASE_URL"];
if (!company || !databaseUrl) {
  console.error(
    company
      ? "DATABASE_URL is not set. Copy .env.example to .env."
      : 'Usage: pnpm ideas "Company name"',
  );
  process.exit(1);
}

await migrateDatabase(databaseUrls(process.env));
const database = connect(databaseUrl);
const input = createInterface({ input: process.stdin, output: process.stdout });
try {
  const { db } = database;
  const companyId = await findOrAddCompany(db, company);
  const ideas = createIdeas(db);
  const isMadeUp = isDemoCompany(company, process.env);
  const gate = createGate(db, actionHandlers(db, { env: process.env, isMadeUp }));

  for (let idea; (idea = await ideas.next(companyId, "doing"));) {
    console.log(`\nI was interrupted while working on this: ${idea.noticed}`);
    console.log("It may or may not be done. Please check, because I will not repeat it.");
    await gate.giveUp(companyId, idea.id);
  }

  let idea = await ideas.next(companyId, "proposed");
  if (!idea) console.log("Nothing needs you right now.");
  while (idea) {
    console.log(`\n${describe(idea)}\n`);
    const answer = await ask();
    if (answer === "later") break;
    if (answer === "no") {
      await gate.decline(companyId, idea.id);
      console.log("Fine. I will not suggest this again.");
    } else {
      const outcome = await gate.carryOut(companyId, idea.id);
      console.log(report(outcome));
      if (outcome.status === "blocked") break; // It stays first in line.
    }
    idea = await ideas.next(companyId, "proposed");
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  input.close();
  await database.close();
}

function report(outcome: Outcome): string {
  switch (outcome.status) {
    case "done":
      return `Done. ${whereItIs(outcome.proof)}`;
    case "with-owner":
      return "Good. I will leave it with you.";
    case "blocked":
      return `Not yet. ${outcome.needs} The idea stays open.`;
    case "failed":
      return "That did not work, and nothing was changed. You can still do it yourself.";
    case "unknown":
      return "Something went wrong halfway. It may have happened, so check before you do it yourself.";
    case "expired":
      return "That came too late, so I did nothing.";
    case "answered":
      return "This was already answered.";
  }
}

function whereItIs({ where, id }: Proof): string {
  switch (where) {
    case "gmail":
      return "The draft is in your Gmail. Nothing was sent.";
    case "outbox":
      return `The draft is in the demo outbox (${id}). Nothing was sent.`;
    case "repeating_work":
      return `I keep looking from now on. To pause it: pnpm repeating "${company}"`;
  }
}

async function ask(): Promise<"yes" | "no" | "later"> {
  for (;;) {
    const typed = await input.question("Shall I? Type yes or no, or press Enter to decide later: ");
    const answer = typed.trim().toLowerCase();
    if (answer === "yes" || answer === "no") return answer;
    if (!answer) return "later";
  }
}

function describe({ noticed, evidence, why, action, answerBy }: Idea): string {
  return [
    noticed,
    "",
    `Where I saw it: ${evidence}`,
    `Why it matters: ${why}`,
    ...(answerBy ? [`Answer by: ${answerBy}`] : []),
    "",
    plan(action),
  ].join("\n");
}

function plan(action: IdeaAction): string {
  switch (action.kind) {
    case "email_draft":
      return [
        "I would write this email as a draft. I will not send it.",
        `  To: ${action.to}`,
        `  Subject: ${action.subject}`,
        "",
        action.body.replace(/^/gm, "  "),
      ].join("\n");
    case "repeat":
      return "I would look for people who wrote to you and got no answer for a day, and write a reply for each. You still say yes or no to every reply, and you can pause this at any time.";
    case "advice":
      return `This is something for you to do:\n${action.text.replace(/^/gm, "  ")}`;
  }
}
