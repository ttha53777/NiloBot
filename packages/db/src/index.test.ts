import type { CompanyId } from "@nilobot/core";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it } from "vitest";
import { migrateDatabase } from "./index.js";
import { createTestDatabase, type TestDatabase } from "./testing.js";

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());

it("has a required company_id, linked to companies, on every business table", async () => {
  const { rows } = await database.admin.execute<{ name: string; scoped: boolean }>(sql`
    select c.relname as name, exists (
      select 1
      from pg_attribute a
      join pg_constraint f on f.conrelid = c.oid and f.contype = 'f' and f.conkey = array[a.attnum]
      where a.attrelid = c.oid and a.attname = 'company_id' and a.attnotnull
        and f.confrelid = 'public.companies'::regclass
    ) as scoped
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
      and c.relname <> 'companies'`);
  expect(rows.length).toBeGreaterThan(0);
  expect(rows.filter((table) => !table.scoped)).toEqual([]);
});

it("can run migrations again, and concurrently", async () => {
  const urls = { adminUrl: database.adminUrl, appUrl: database.url };
  await Promise.all([migrateDatabase(urls), migrateDatabase(urls)]);
});

it("refuses an app address that could see every company", async () => {
  const urls = { adminUrl: database.adminUrl, appUrl: database.adminUrl };
  await expect(migrateDatabase(urls)).rejects.toThrow("must sign in as nilobot_app");

  // The name in front looks right, but the address signs in as the owner.
  const disguised = new URL(database.url);
  const owner = new URL(database.adminUrl);
  disguised.searchParams.set("user", owner.username);
  disguised.searchParams.set("password", owner.password);
  await expect(
    migrateDatabase({ adminUrl: database.adminUrl, appUrl: disguised.href }),
  ).rejects.toThrow("no extra rights");
});

it("survives losing its connection in the middle of a query", async () => {
  const { db } = database;
  const company = "00000000-0000-4000-8000-00000000000a" as CompanyId;
  // An error nobody listens for would also fail the test run.
  await expect(
    db.forCompany(company, (tx) =>
      tx.execute(sql`select pg_terminate_backend(pg_backend_pid()), pg_sleep(5)`),
    ),
  ).rejects.toThrow();
  const { rows } = await db.forCompany(company, (tx) => tx.execute(sql`select 1 as one`));
  expect(rows).toEqual([{ one: 1 }]);
});
