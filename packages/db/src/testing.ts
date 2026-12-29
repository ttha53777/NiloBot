// Test support. Production code must not import this.
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseEnv } from "node:util";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import { APP_ROLE, connect, migrateDatabase, type Database } from "./index.js";
import * as schema from "./schema.js";

export interface TestDatabase extends Database {
  /** Signs in as the app does. */
  url: string;
  adminUrl: string;
  /** Sees every company. For setting up a test and checking what was saved. */
  admin: NodePgDatabase<typeof schema>;
}

// Only the database lines of .env are used. The app role's password is shared by the whole server,
// so a test with another one would lock out a running worker.
const envFile = fileURLToPath(new URL("../../../.env", import.meta.url));
const env = {
  ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, "utf8")) : {}),
  ...process.env,
};

const serverUrl = env["DATABASE_ADMIN_URL"] ?? "postgres://nilobot:nilobot@localhost:5432/nilobot";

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

/** The app's address for a database, with the password it already has. */
function appUrlFor(adminUrl: URL): string {
  const url = new URL(adminUrl);
  const own = env["DATABASE_URL"] ? new URL(env["DATABASE_URL"]) : null;
  url.username = APP_ROLE;
  url.password = own?.username === APP_ROLE ? own.password : APP_ROLE;
  return url.href;
}

/** Creates a migrated database for one test file. close() drops it. */
export async function createTestDatabase(): Promise<TestDatabase> {
  const name = `nilobot_test_${randomUUID().replaceAll("-", "")}`;
  await onServer(`create database ${name}`);
  const adminUrl = new URL(serverUrl);
  adminUrl.pathname = `/${name}`;
  const url = appUrlFor(adminUrl);
  await migrateDatabase({ adminUrl: adminUrl.href, appUrl: url });
  const database = connect(url);
  const pool = new pg.Pool({ connectionString: adminUrl.href });
  pool.on("error", () => undefined); // Dropping the database cuts the connections.
  return {
    db: database.db,
    url,
    adminUrl: adminUrl.href,
    admin: drizzle(pool, { schema }),
    close: async () => {
      await database.close();
      await pool.end();
      await onServer(`drop database ${name} with (force)`);
    },
  };
}
