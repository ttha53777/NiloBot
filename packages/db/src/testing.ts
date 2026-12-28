// Test support. Production code must not import this.
import { randomUUID } from "node:crypto";
import pg from "pg";
import { connect, migrateDatabase, type Database } from "./index.js";

export interface TestDatabase extends Database {
  url: string;
}

const serverUrl =
  process.env["DATABASE_URL"] ?? "postgres://nilobot:nilobot@localhost:5432/nilobot";

async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: serverUrl });
  try {
    await client.connect();
  } catch (cause) {
    throw new Error("Tests need Postgres. Run `docker compose up -d --wait`.", { cause });
  }
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Creates a migrated database for one test file. close() drops it. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `nilobot_test_${randomUUID().replaceAll("-", "")}`;
  await onServer(`create database ${name}`);
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  await migrateDatabase(url.href);
  const database = connect(url.href);
  return {
    db: database.db,
    url: url.href,
    close: async () => {
      await database.close();
      await onServer(`drop database ${name} with (force)`);
    },
  };
}
