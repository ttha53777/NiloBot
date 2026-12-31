// What the database itself guarantees about keeping companies apart (ADR-0014), also when a query
// forgets to filter by company.
import type { CompanyId } from "@nilobot/core";
import { sql } from "drizzle-orm";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, type TestDatabase } from "./testing.js";

const A = "00000000-0000-4000-8000-00000000000a" as CompanyId;
const B = "00000000-0000-4000-8000-00000000000b" as CompanyId;
const TABLES = [
  "spend_entries",
  "website_checks",
  "website_pages",
  "website_findings",
  "connections",
  "agent_threads",
  "agent_runs",
  "agent_messages",
  "company_facts",
  "ideas",
  "repeating_work",
  "repeating_items",
  "demo_outbox",
  "audit_log",
];

/** One row in every business table. Each id ends like the company's. */
function rowsFor(company: string, letter: string) {
  const id = (n: number) => `00000000-0000-4000-8000-0000000000${n}${letter}`;
  return `
    insert into companies (id, name) values ('${company}', '${letter}');
    insert into spend_entries (company_id, key, purpose, status, amount_micros)
      values ('${company}', 'k', 'p', 'settled', 1);
    insert into website_checks (id, company_id, site_url, limits)
      values ('${id(1)}', '${company}', 'u', '[]');
    insert into website_pages (company_id, check_id, url, title, description, text)
      values ('${company}', '${id(1)}', 'u', 't', 'd', 'x');
    insert into website_findings
      (company_id, check_id, rank, rule, severity, title, why, fix, evidence)
      values ('${company}', '${id(1)}', 1, 'r', 'low', 't', 'w', 'f', '[]');
    insert into connections (company_id, app, account, secret)
      values ('${company}', 'gmail', 'a', 's');
    insert into agent_threads (id, company_id) values ('${id(2)}', '${company}');
    insert into agent_runs (id, company_id, thread_id, status)
      values ('${id(3)}', '${company}', '${id(2)}', 'done');
    insert into agent_messages (company_id, thread_id, run_id, key, content)
      values ('${company}', '${id(2)}', '${id(3)}', 'k', '{}');
    insert into company_facts (company_id, fact, source) values ('${company}', 'f', 'owner');
    insert into ideas (company_id, topic, noticed, evidence, why, action)
      values ('${company}', 't', 'n', 'e', 'w', '{}');
    insert into repeating_work (id, company_id, kind)
      values ('${id(4)}', '${company}', 'unanswered_customers');
    insert into repeating_items (company_id, work_id, item)
      values ('${company}', '${id(4)}', 'i');
    insert into demo_outbox (company_id, key, "to", subject, body)
      values ('${company}', 'k', 't', 's', 'b');
    insert into audit_log (company_id, event, subject, detail)
      values ('${company}', 'research.asked', 's', '{}');`;
}

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
  await database.admin.execute(sql.raw(rowsFor(A, "a") + rowsFor(B, "b")));
});
afterAll(() => database.close());

/** The error Postgres gave, which Drizzle wraps in one that only shows the query. */
const reason = (work: Promise<unknown>) =>
  work.then(
    () => "allowed",
    (error: Error) => (error.cause as Error | undefined)?.message ?? error.message,
  );
const asA = (statement: string) =>
  database.db.forCompany(A, (tx) => tx.execute(sql.raw(statement)));

describe("row-level security", () => {
  it.each(TABLES)("shows a company only its own rows in %s", async (table) => {
    const { rows } = await asA(`select company_id from ${table}`);
    expect(rows).toEqual([{ company_id: A }]);
  });

  it("shows a company only itself", async () => {
    expect((await asA("select id from companies")).rows).toEqual([{ id: A }]);
  });

  it("is on, with a rule, for every table", async () => {
    const { rows } = await database.admin.execute<{ name: string }>(sql`
      select c.relname as name from pg_class c
      where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
        and (not c.relrowsecurity
          or not exists (select 1 from pg_policy p where p.polrelid = c.oid))`);
    expect(rows).toEqual([]);
  });

  it("shows nothing when no company was chosen, also on a reused connection", async () => {
    const client = new pg.Client({ connectionString: database.url });
    await client.connect();
    try {
      await client.query("begin");
      await client.query("select set_config('nilobot.company_id', $1, true)", [A]);
      await client.query("commit");
      for (const table of ["companies", ...TABLES]) {
        expect((await client.query(`select * from ${table}`)).rows).toEqual([]);
      }
    } finally {
      await client.end();
    }
  });

  it("refuses a row for another company", async () => {
    const insert = `insert into company_facts (company_id, fact, source) values ('${B}', 'x', 'owner')`;
    expect(await reason(asA(insert))).toMatch(/row-level security/);
  });

  it("cannot change or delete another company's rows", async () => {
    expect((await asA(`update ideas set status = 'done' where company_id = '${B}'`)).rowCount).toBe(
      0,
    );
    expect((await asA(`delete from agent_threads where company_id = '${B}'`)).rowCount).toBe(0);
  });

  it.each([
    "update companies set monthly_spend_cap_micros = 999000000",
    `insert into companies (name) values ('x')`,
    "delete from companies",
    "delete from audit_log",
    "update audit_log set event = 'idea.declined'",
    "delete from spend_entries",
    "select * from dbos.workflow_status",
  ])("does not let the app run: %s", async (statement) => {
    expect(await reason(asA(statement))).toMatch(/permission denied|does not exist/);
  });
});

describe("links between tables", () => {
  // Also for the database's owner: Postgres checks links without row-level security.
  it.each([
    `insert into agent_runs (company_id, thread_id, status)
       values ('${A}', '00000000-0000-4000-8000-00000000002b', 'done')`,
    `insert into agent_messages (company_id, thread_id, key, content)
       values ('${A}', '00000000-0000-4000-8000-00000000002b', 'y', '{}')`,
    `insert into agent_messages (company_id, thread_id, run_id, key, content)
       values ('${A}', '00000000-0000-4000-8000-00000000002a',
         '00000000-0000-4000-8000-00000000003b', 'y', '{}')`,
    `insert into repeating_items (company_id, work_id, item)
       values ('${A}', '00000000-0000-4000-8000-00000000004b', 'j')`,
    `insert into website_pages (company_id, check_id, url, title, description, text)
       values ('${A}', '00000000-0000-4000-8000-00000000001b', 'u', 't', 'd', 'x')`,
    `insert into website_findings
       (company_id, check_id, rank, rule, severity, title, why, fix, evidence)
       values ('${A}', '00000000-0000-4000-8000-00000000001b', 2, 'r', 'low', 't', 'w', 'f', '[]')`,
  ])("cannot cross companies: %s", async (statement) => {
    expect(await reason(database.admin.execute(sql.raw(statement)))).toMatch(/foreign key/);
  });
});

describe("work across companies", () => {
  it("finds who has a message waiting, without reading it", async () => {
    const waiting = await database.db.waitingMessages();
    expect(waiting.map(({ companyId }) => companyId).sort()).toEqual([A, B]);
    expect(Object.keys(waiting[0]!).sort()).toEqual(["companyId", "messageId", "threadId"]);
  });

  it("finds a company by name or website, or adds it", async () => {
    const { db } = database;
    expect(await db.findOrAddCompany({ name: "a" })).toBe(A);
    const added = await db.findOrAddCompany({ name: "c.example", websiteUrl: "c.example" });
    expect(await db.findOrAddCompany({ name: "other", websiteUrl: "c.example" })).toBe(added);
  });
});
