import { sql } from "drizzle-orm";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { listen, notify } from "./index.js";
import { createTestDatabase, type TestDatabase } from "./testing.js";

let database: TestDatabase;
beforeAll(async () => {
  database = await createTestDatabase();
});
afterAll(() => database.close());

it("delivers messages, also after losing the connection", async () => {
  const received: unknown[] = [];
  const listener = await listen(database.url, "test", (payload) => received.push(payload));
  await notify(database.admin, "test", { text: "it's one" });
  await vi.waitFor(() => expect(received).toEqual([{ text: "it's one" }]));

  await database.admin.execute(sql`
    select pg_terminate_backend(pid) from pg_stat_activity
    where datname = current_database() and query like 'listen %'`);
  await vi.waitFor(
    async () => {
      await notify(database.admin, "test", "two");
      expect(received).toContain("two");
    },
    { timeout: 10_000, interval: 200 },
  );
  await listener.close();
}, 15_000);

it("reports a database it cannot reach at the start", async () => {
  await expect(listen("postgres://localhost:1/none", "test", () => {})).rejects.toThrow();
});
