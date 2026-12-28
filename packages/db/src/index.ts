// @nilobot/db: database schema, migrations and connection.
import { fileURLToPath } from "node:url";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import * as schema from "./schema.js";

export * from "./notify.js";
export * from "./schema.js";

export type Db = NodePgDatabase<typeof schema>;

export interface Database {
  db: Db;
  close(): Promise<void>;
}

export function connect(databaseUrl: string): Database {
  const pool = new pg.Pool({ connectionString: databaseUrl });
  // Without a listener, losing an idle connection would crash the process. The pool replaces it.
  pool.on("error", (error) => console.error("Lost an idle database connection:", error.message));
  return { db: drizzle(pool, { schema }), close: () => pool.end() };
}

const MIGRATION_LOCK = 727_001;

/** Applies pending migrations. Safe when several processes start at once. */
export async function migrateDatabase(databaseUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    });
  } finally {
    await client.end(); // Also releases the lock.
  }
}
