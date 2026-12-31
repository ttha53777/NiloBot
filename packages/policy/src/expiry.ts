import { record } from "@nilobot/audit";
import type { CompanyId } from "@nilobot/core";
import { ideas, type Tx } from "@nilobot/db";
import { and, eq, lte, sql } from "drizzle-orm";

/**
 * Closes ideas that nobody answered in time. Call it before looking at what waits, so nobody ever
 * sees or accepts one that is too late.
 */
export async function closeExpired(tx: Tx, companyId: CompanyId): Promise<void> {
  const closed = await tx
    .update(ideas)
    .set({ status: "expired", answeredAt: sql`now()` })
    .where(
      and(
        eq(ideas.companyId, companyId),
        eq(ideas.status, "proposed"),
        lte(ideas.expiresAt, sql`now()`),
      ),
    )
    .returning({ id: ideas.id, action: ideas.action });
  for (const { id, action } of closed) {
    await record(tx, companyId, {
      event: "idea.expired",
      subject: id,
      detail: { kind: action.kind },
    });
  }
}
