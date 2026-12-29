import { sql } from "drizzle-orm";
import pg from "pg";
import type { Tx } from "./index.js";

// Quick messages between processes. They get lost when nobody is listening, so they may only
// speed things up: whatever matters must also be in a table. Postgres limits one to 8000 bytes.

/** Inside a transaction, it is sent only if the transaction commits. */
export async function notify(
  db: Pick<Tx, "execute">,
  channel: string,
  payload: unknown,
): Promise<void> {
  await db.execute(sql`select pg_notify(${channel}, ${JSON.stringify(payload)})`);
}

const RECONNECT_MS = 1_000;

/** Calls `onMessage` for every notification until closed. Reconnects by itself. */
export async function listen(
  databaseUrl: string,
  channel: string,
  onMessage: (payload: unknown) => void,
): Promise<{ close(): Promise<void> }> {
  let client: pg.Client | undefined;
  let retry: NodeJS.Timeout | undefined;
  let closed = false;

  const open = async () => {
    const next = new pg.Client({ connectionString: databaseUrl, keepAlive: true });
    let lost = false;
    const onLost = () => {
      if (lost || closed) return;
      lost = true;
      retry = setTimeout(() => void open().catch(() => undefined), RECONNECT_MS);
    };
    next.on("error", onLost);
    next.on("end", onLost);
    next.on("notification", ({ payload }) => onMessage(JSON.parse(payload ?? "null")));
    client = next;
    try {
      await next.connect();
      await next.query(`listen ${pg.escapeIdentifier(channel)}`);
    } catch (error) {
      onLost();
      throw error;
    }
    if (closed) await next.end();
  };

  try {
    await open();
  } catch (error) {
    // Failing at the start is a setup problem, so report it instead of retrying quietly.
    closed = true;
    clearTimeout(retry);
    throw error;
  }
  return {
    async close() {
      closed = true;
      clearTimeout(retry);
      await client?.end();
    },
  };
}
