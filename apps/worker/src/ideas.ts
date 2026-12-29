// Shows what NiloBot suggests, one idea at a time, and does it on a yes: pnpm ideas "Company name"
import { createInterface } from "node:readline/promises";
import { createIdeas, type Idea } from "@nilobot/agent";
import type { IdeaAction } from "@nilobot/core";
import { connect, databaseUrls, migrateDatabase } from "@nilobot/db";
import { createGate } from "@nilobot/policy";
import { carryOut } from "./actions.js";
import { findOrAddCompany } from "./company.js";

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
  const gate = createGate(db);

  for (let idea; (idea = await ideas.next(companyId, "doing"));) {
    console.log(`\nI was interrupted while working on this: ${idea.noticed}`);
    console.log("It may or may not be done. Please check, because I will not repeat it.");
    await ideas.giveUp(companyId, idea.id);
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
      const outcome = await gate.carryOut(companyId, idea.id, (action) =>
        carryOut(db, companyId, action),
      );
      if (outcome.status === "done") console.log(outcome.result);
      if (outcome.status === "answered") console.log("This was already answered.");
      if (outcome.status === "failed") {
        console.log(
          "That went wrong. It may still have happened, so check before you do it yourself.",
        );
      }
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

async function ask(): Promise<"yes" | "no" | "later"> {
  for (;;) {
    const typed = await input.question("Shall I? Type yes or no, or press Enter to decide later: ");
    const answer = typed.trim().toLowerCase();
    if (answer === "yes" || answer === "no") return answer;
    if (!answer) return "later";
  }
}

function describe({ noticed, evidence, why, action }: Idea): string {
  return [
    noticed,
    "",
    `Where I saw it: ${evidence}`,
    `Why it matters: ${why}`,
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
    case "advice":
      return `This is something for you to do:\n${action.text.replace(/^/gm, "  ")}`;
  }
}
