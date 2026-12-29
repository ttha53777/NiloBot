import type { CompanyId } from "@nilobot/core";
import { connections, type Db } from "@nilobot/db";
import { and, asc, eq } from "drizzle-orm";
import type { Vault } from "./vault.js";

export type AppName = (typeof connections.$inferSelect)["app"];

export interface Connection {
  companyId: CompanyId;
  app: AppName;
  /** Which account at that app, such as an email address. */
  account: string;
}

export interface Connections {
  /**
   * Connecting the same account again replaces its secret. `consent` is what the owner agreed to.
   */
  save(connection: Connection, secret: string, consent?: string): Promise<void>;
  /** Leave out `app` for all of them. */
  list(companyId: CompanyId, app?: AppName): Promise<Connection[]>;
  /** What the owner agreed to when connecting it. Null when it is not connected. */
  consent(connection: Connection): Promise<string | null>;
  /** Null when it is not connected. Never show the result to a model, or log it. */
  secret(connection: Connection): Promise<string | null>;
  /** Like `save`, but does nothing if it was disconnected in the meantime. */
  renew(connection: Connection, secret: string): Promise<void>;
  remove(connection: Connection): Promise<void>;
}

export function createConnections(db: Db, vault: Vault): Connections {
  // A secret copied to another company's row cannot be opened there.
  const context = ({ companyId, app, account }: Connection) =>
    JSON.stringify([companyId, app, account]);
  const isThis = ({ companyId, app, account }: Connection) =>
    and(
      eq(connections.companyId, companyId),
      eq(connections.app, app),
      eq(connections.account, account),
    );

  return {
    async save({ companyId, app, account }, plain, consent) {
      const secret = vault.seal(plain, context({ companyId, app, account }));
      await db.forCompany(companyId, (tx) =>
        tx
          .insert(connections)
          .values({ companyId, app, account, secret, consent })
          .onConflictDoUpdate({
            target: [connections.companyId, connections.app, connections.account],
            set: { secret, consent },
          }),
      );
    },
    list: (companyId, app) =>
      db.forCompany(companyId, (tx) =>
        tx
          .select({
            companyId: connections.companyId,
            app: connections.app,
            account: connections.account,
          })
          .from(connections)
          .where(and(eq(connections.companyId, companyId), app && eq(connections.app, app)))
          .orderBy(asc(connections.createdAt)),
      ),
    async consent(connection) {
      const [row] = await db.forCompany(connection.companyId, (tx) =>
        tx.select({ consent: connections.consent }).from(connections).where(isThis(connection)),
      );
      return row?.consent ?? null;
    },
    async secret(connection) {
      const [row] = await db.forCompany(connection.companyId, (tx) =>
        tx.select({ secret: connections.secret }).from(connections).where(isThis(connection)),
      );
      return row ? vault.open(row.secret, context(connection)) : null;
    },
    async renew(connection, plain) {
      const secret = vault.seal(plain, context(connection));
      await db.forCompany(connection.companyId, (tx) =>
        tx.update(connections).set({ secret }).where(isThis(connection)),
      );
    },
    async remove(connection) {
      await db.forCompany(connection.companyId, (tx) =>
        tx.delete(connections).where(isThis(connection)),
      );
    },
  };
}
