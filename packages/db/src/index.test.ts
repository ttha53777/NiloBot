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
  const { rows } = await database.db.execute<{ name: string; scoped: boolean }>(sql`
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
  await Promise.all([migrateDatabase(database.url), migrateDatabase(database.url)]);
});
