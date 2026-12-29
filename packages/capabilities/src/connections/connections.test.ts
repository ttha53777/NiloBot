import { randomBytes } from "node:crypto";
import type { CompanyId } from "@nilobot/core";
import { companies, connections as table } from "@nilobot/db";
import { createTestDatabase, type TestDatabase } from "@nilobot/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, expect, test } from "vitest";
import { createConnections, type Connections } from "./connections.js";
import { createVault } from "./vault.js";

const vault = createVault(randomBytes(32).toString("base64"));
let database: TestDatabase;
let connections: Connections;

beforeAll(async () => {
  database = await createTestDatabase();
  connections = createConnections(database.db, vault);
});
afterAll(() => database.close());

async function addCompany(): Promise<CompanyId> {
  const [row] = await database.admin.insert(companies).values({ name: "Test" }).returning();
  return row!.id;
}
const gmail = (companyId: CompanyId) => ({ companyId, app: "gmail" as const, account: "a@b.c" });

test("a sealed secret opens only with its own key and in its own place", () => {
  const sealed = vault.seal("secret", "here");
  expect(sealed).not.toContain("secret");
  expect(vault.seal("secret", "here")).not.toBe(sealed);
  expect(vault.open(sealed, "here")).toBe("secret");
  expect(() => vault.open(sealed, "elsewhere")).toThrow();
  const other = createVault(randomBytes(32).toString("base64"));
  expect(() => other.open(sealed, "here")).toThrow();
});

test("a missing or short key is refused", () => {
  expect(() => createVault(undefined)).toThrow("ENCRYPTION_KEY");
  expect(() => createVault("c2hvcnQ=")).toThrow("ENCRYPTION_KEY");
});

test("connecting again replaces the secret, and disconnecting deletes it", async () => {
  const connection = gmail(await addCompany());
  await connections.save(connection, "first");
  await connections.save(connection, "second");
  expect(await connections.list(connection.companyId, "gmail")).toEqual([connection]);
  expect(await connections.secret(connection)).toBe("second");
  await connections.remove(connection);
  expect(await connections.secret(connection)).toBeNull();
});

test("the database holds no readable secret, and another company cannot use it", async () => {
  const mine = gmail(await addCompany());
  const theirs = gmail(await addCompany());
  await connections.save(mine, "refresh-token");
  expect(await connections.secret(theirs)).toBeNull();

  const [row] = await database.admin
    .select()
    .from(table)
    .where(eq(table.companyId, mine.companyId));
  expect(JSON.stringify(row)).not.toContain("refresh-token");
  await database.admin.insert(table).values({ ...theirs, secret: row!.secret });
  await expect(connections.secret(theirs)).rejects.toThrow();
});
