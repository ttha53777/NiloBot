import type { CompanyId } from "@nilobot/core";
import { agentThreads, auditLog, ideas, type Db } from "@nilobot/db";
import { and, eq } from "drizzle-orm";

/**
 * Deletes everything of ours that Hermes had a hand in. We cannot tell which app an answer or idea
 * came from, so all of them go when one app is disconnected. Saved facts stay. Hermes's own copies
 * are deleted with its containers.
 */
export async function forgetHermesWork(db: Db, companyId: CompanyId): Promise<void> {
  await db.forCompany(companyId, async (tx) => {
    await tx.delete(agentThreads).where(eq(agentThreads.companyId, companyId));
    await tx.delete(ideas).where(eq(ideas.companyId, companyId));
    // That a question was asked stays in the log. Its text may hold something from the app.
    await tx
      .update(auditLog)
      .set({ detail: {} })
      .where(and(eq(auditLog.companyId, companyId), eq(auditLog.event, "research.asked")));
  });
}
