// @nilobot/db: database schema, migrations and connection.
import { fileURLToPath } from "node:url";
import type { CompanyId } from "@nilobot/core";
import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { notify } from "./notify.js";
import * as schema from "./schema.js";

export * from "./notify.js";
export * from "./schema.js";

/** Queries inside one company. Only `forCompany` gives one out. */
export type Tx = Parameters<Parameters<NodePgDatabase<typeof schema>["transaction"]>[0]>[0];

export interface WaitingMessage {
  messageId: string;
  threadId: string;
  companyId: CompanyId;
}

/**
 * The database as the app sees it. Rows can only be reached through `forCompany`, and the database
 * itself keeps everyone else's out (ADR-0014). The rest of this interface is all that may be done
 * without choosing a company.
 */
export interface Db {
  /**
   * Runs `work` in a transaction that sees only this company's rows. Do not call it again from
   * inside `work`, and keep slow things such as model calls outside.
   */
  forCompany<T>(companyId: CompanyId, work: (tx: Tx) => Promise<T>): Promise<T>;
  /** The oldest message of every conversation that waits and has nobody working on it. */
  waitingMessages(): Promise<WaitingMessage[]>;
  /**
   * By website if one is given, else by name. Only for our command line: two real companies can
   * share a name.
   */
  findOrAddCompany(company: { name: string; websiteUrl?: string | null }): Promise<CompanyId>;
  notify(channel: string, payload: unknown): Promise<void>;
}

export interface Database {
  db: Db;
  close(): Promise<void>;
}

/** The role that the app signs in as. It is made by a migration. */
export const APP_ROLE = "nilobot_app";

/** `appUrl` must sign in as `APP_ROLE`, see `migrateDatabase`. */
export function connect(appUrl: string): Database {
  const pool = new pg.Pool({ connectionString: appUrl });
  // Without a listener, losing an idle connection would crash the process. The pool replaces it.
  pool.on("error", (error) => console.error("Lost an idle database connection:", error.message));
  // The same for a connection in use, which the pool does not listen to. Its query still fails.
  pool.on("connect", (client) => client.on("error", () => undefined));
  const raw = drizzle(pool, { schema });
  const db: Db = {
    forCompany: (companyId, work) =>
      raw.transaction(async (tx) => {
        // Only for this transaction, so the next user of the connection starts with nothing.
        await tx.execute(sql`select set_config('nilobot.company_id', ${companyId}, true)`);
        return work(tx);
      }),
    async waitingMessages() {
      const { rows } = await raw.execute<{
        message_id: string;
        thread_id: string;
        company_id: CompanyId;
      }>(sql`select * from nilobot_waiting_messages()`);
      return rows.map((row) => ({
        messageId: row.message_id,
        threadId: row.thread_id,
        companyId: row.company_id,
      }));
    },
    async findOrAddCompany({ name, websiteUrl = null }) {
      const { rows } = await raw.execute<{ id: CompanyId }>(
        sql`select nilobot_find_or_add_company(${name}, ${websiteUrl}) as id`,
      );
      return rows[0]!.id;
    },
    notify: (channel, payload) => notify(raw, channel, payload),
  };
  return { db, close: () => pool.end() };
}

export interface DatabaseUrls {
  /** Owns the tables. For migrations and the runtime, never for reading business data. */
  adminUrl: string;
  /** What `connect` gets. It must sign in as `APP_ROLE`. */
  appUrl: string;
}

/** The two addresses from .env. */
export function databaseUrls(env: NodeJS.ProcessEnv): DatabaseUrls {
  const adminUrl = env["DATABASE_ADMIN_URL"];
  const appUrl = env["DATABASE_URL"];
  if (!adminUrl || !appUrl) {
    throw new Error("Set DATABASE_URL and DATABASE_ADMIN_URL. See .env.example.");
  }
  return { adminUrl, appUrl };
}

const MIGRATION_LOCK = 727_001;

/**
 * Applies pending migrations, and lets the app sign in with the password in `appUrl`. Safe when
 * several processes start at once.
 */
export async function migrateDatabase({ adminUrl, appUrl }: DatabaseUrls): Promise<void> {
  const app = new URL(appUrl);
  // Any other user could see every company's rows without anyone noticing.
  if (app.username !== APP_ROLE) {
    throw new Error(`DATABASE_URL must sign in as ${APP_ROLE}. See .env.example.`);
  }
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
    await migrate(drizzle(client), {
      migrationsFolder: fileURLToPath(new URL("../migrations", import.meta.url)),
    });
    await allowSignIn(client, appUrl, decodeURIComponent(app.password));
    await assertRestricted(appUrl);
  } finally {
    await client.end(); // Also releases the lock.
  }
}

/** Asks the database who the app really is: an address can name another user further on. */
async function assertRestricted(appUrl: string): Promise<void> {
  const app = new pg.Client({ connectionString: appUrl });
  await app.connect();
  try {
    const { rows } = await app.query<{ safe: boolean }>(
      `select rolname = $1 and not rolsuper and not rolbypassrls as safe
       from pg_roles where rolname = current_user`,
      [APP_ROLE],
    );
    if (!rows[0]?.safe) {
      throw new Error(`DATABASE_URL must sign in as ${APP_ROLE}, with no extra rights.`);
    }
  } finally {
    await app.end();
  }
}

async function allowSignIn(admin: pg.Client, appUrl: string, password: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    const app = new pg.Client({ connectionString: appUrl });
    try {
      await app.connect();
      await app.end();
      return;
    } catch {
      // Not set up yet, or the password changed.
    }
    try {
      await admin.query(`alter role ${APP_ROLE} login password ${pg.escapeLiteral(password)}`);
      return;
    } catch (error) {
      // The lock above covers one database, and the role is shared by all of them.
      if (attempt >= 5) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
    }
  }
}
