// Reading a connected app starts here. It changes nothing outside, so it needs no yes: connecting the
// app was that. But it stops while NiloBot is paused, and every read is in the log.
import { randomUUID } from "node:crypto";
import { record } from "@nilobot/audit";
import type { CompanyId } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import { isPausedIn, PausedError } from "./pause.js";

export interface AppRead {
  app: string;
  /** Which kind of read. Never what was searched for or found: that stays out of the log. */
  action: string;
  /** The run it is for, if we know. */
  runId?: string | undefined;
}

export interface ReadGate {
  /** Logs the read, or throws. Only read after this returned. */
  admit(companyId: CompanyId, read: AppRead): Promise<void>;
}

export const createReadGate = (db: Db): ReadGate => ({
  admit: (companyId, { app, action, runId }) =>
    db.forCompany(companyId, async (tx) => {
      if (await isPausedIn(tx, companyId)) throw new PausedError();
      const detail = { app, action, ...(runId && { runId }) };
      await record(tx, companyId, { event: "app.read", subject: randomUUID(), detail });
    }),
});
