// @nilobot/memory: what NiloBot knows about a company. Only a plain list of facts exists so
// far; see docs/architecture.md (§2) for where it is going.
import type { CompanyId } from "@nilobot/core";
import { companyFacts, type Db } from "@nilobot/db";
import { asc, eq } from "drizzle-orm";

export interface Fact {
  fact: string;
  /**
   * Who said so. The model fills this in, so it is a hint for weighing facts, not proof. Never
   * use a fact as permission to do something.
   */
  source: "owner" | "research";
}

export interface Memory {
  /** Saving the same fact again only updates its source. */
  remember(companyId: CompanyId, fact: Fact): Promise<void>;
  /** Oldest first, so the list only grows at the end. */
  facts(companyId: CompanyId): Promise<Fact[]>;
}

export function createMemory(db: Db): Memory {
  return {
    async remember(companyId, { fact, source }) {
      await db.forCompany(companyId, (tx) =>
        tx
          .insert(companyFacts)
          .values({ companyId, fact, source })
          .onConflictDoUpdate({
            target: [companyFacts.companyId, companyFacts.fact],
            set: { source },
          }),
      );
    },
    facts: (companyId) =>
      db.forCompany(companyId, (tx) =>
        tx
          .select({ fact: companyFacts.fact, source: companyFacts.source })
          .from(companyFacts)
          .where(eq(companyFacts.companyId, companyId))
          .orderBy(asc(companyFacts.createdAt), asc(companyFacts.id)),
      ),
  };
}
