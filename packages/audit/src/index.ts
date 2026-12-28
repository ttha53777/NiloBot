// @nilobot/audit: the record of what NiloBot did. Entries are only ever added. See
// docs/architecture.md (§8).
import type { CompanyId } from "@nilobot/core";
import { auditLog, type Db } from "@nilobot/db";

export interface AuditEntry {
  event: (typeof auditLog.$inferSelect)["event"];
  /** What it is about, such as the ID of an idea. */
  subject: string;
  /** Leave out what came from a connected app: this stays when the app is disconnected. */
  detail?: Record<string, unknown>;
}

/**
 * Returns false if this event was already recorded for this subject. Give it a transaction to
 * record something together with the change itself.
 */
export async function record(
  db: Pick<Db, "insert">,
  companyId: CompanyId,
  { event, subject, detail = {} }: AuditEntry,
): Promise<boolean> {
  const added = await db
    .insert(auditLog)
    .values({ companyId, event, subject, detail })
    .onConflictDoNothing()
    .returning({ id: auditLog.id });
  return added.length > 0;
}
