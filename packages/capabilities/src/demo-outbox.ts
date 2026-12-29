// Where the made-up restaurant's emails go, because it has no mailbox. It lets us try everything up
// to a finished draft without an account anywhere.
import type { CompanyId } from "@nilobot/core";
import { demoOutbox, type Db } from "@nilobot/db";
import { and, eq } from "drizzle-orm";

export interface EmailDraft {
  to: string;
  subject: string;
  body: string;
}

export interface DemoOutbox {
  /** Saving the same key again returns the first draft. */
  save(companyId: CompanyId, key: string, draft: EmailDraft): Promise<{ id: string }>;
}

export const createDemoOutbox = (db: Db): DemoOutbox => ({
  save: (companyId, key, { to, subject, body }) =>
    db.forCompany(companyId, async (tx) => {
      await tx
        .insert(demoOutbox)
        .values({ companyId, key, to, subject, body })
        .onConflictDoNothing();
      // Read back, so the proof is what is really there.
      const [saved] = await tx
        .select({ id: demoOutbox.id })
        .from(demoOutbox)
        .where(and(eq(demoOutbox.companyId, companyId), eq(demoOutbox.key, key)));
      if (!saved) throw new Error("The draft was not saved");
      return saved;
    }),
});
