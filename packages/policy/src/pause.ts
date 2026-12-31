// The owner's one switch that stops everything. Spending, acting and reading apps each look at it
// themselves, so nothing depends on the rest of NiloBot remembering to.
import { randomUUID } from "node:crypto";
import { record } from "@nilobot/audit";
import type { CompanyId } from "@nilobot/core";
import { companies, type Db, type Tx } from "@nilobot/db";
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm";

export interface PauseSwitch {
  isPaused(companyId: CompanyId): Promise<boolean>;
  /** Work that is going on stops at its next step. An action that already started is finished. */
  pause(companyId: CompanyId): Promise<void>;
  resume(companyId: CompanyId): Promise<void>;
}

export class PausedError extends Error {
  override name = "PausedError";
  constructor() {
    super("The owner paused NiloBot. Stop here.");
  }
}

export function createPauseSwitch(db: Db): PauseSwitch {
  return {
    isPaused: (companyId) => db.forCompany(companyId, (tx) => isPausedIn(tx, companyId)),
    pause: (companyId) =>
      db.forCompany(companyId, async (tx) => {
        const changed = await tx
          .update(companies)
          .set({ pausedAt: sql`now()` })
          .where(and(eq(companies.id, companyId), isNull(companies.pausedAt)))
          .returning({ id: companies.id });
        if (changed.length === 0) return;
        await record(tx, companyId, { event: "company.paused", subject: randomUUID() });
      }),
    resume: (companyId) =>
      db.forCompany(companyId, async (tx) => {
        const changed = await tx
          .update(companies)
          .set({ pausedAt: null })
          .where(and(eq(companies.id, companyId), isNotNull(companies.pausedAt)))
          .returning({ id: companies.id });
        if (changed.length === 0) return;
        await record(tx, companyId, { event: "company.resumed", subject: randomUUID() });
      }),
  };
}

/** Until `tx` ends, a pause has to wait. So what `tx` starts really started before the pause. */
export async function isPausedIn(tx: Tx, companyId: CompanyId): Promise<boolean> {
  const [company] = await tx
    .select({ pausedAt: companies.pausedAt })
    .from(companies)
    .where(eq(companies.id, companyId))
    .for("share");
  if (!company) throw new Error("Unknown company");
  return company.pausedAt !== null;
}
