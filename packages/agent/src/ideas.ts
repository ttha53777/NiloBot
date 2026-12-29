// Ideas: what NiloBot noticed, and what it would do about it. The owner answers yes or no, and the
// policy gate carries out a yes (ADR-0013).
import type { CompanyId, IdeaAction } from "@nilobot/core";
import { ideas, type Db } from "@nilobot/db";
import { and, asc, count, desc, eq } from "drizzle-orm";

export interface NewIdea {
  /** The same topic is never suggested twice. */
  topic: string;
  noticed: string;
  evidence: string;
  why: string;
  action: IdeaAction;
}

export interface Idea extends NewIdea {
  id: string;
}

export type IdeaStatus = (typeof ideas.$inferSelect)["status"];

export interface Ideas {
  suggest(companyId: CompanyId, idea: NewIdea): Promise<"saved" | "known" | "too-many">;
  /** Newest first. */
  past(companyId: CompanyId): Promise<{ topic: string; noticed: string; status: IdeaStatus }[]>;
  /** The oldest one in this state. */
  next(companyId: CompanyId, status: IdeaStatus): Promise<Idea | null>;
  /** After telling the owner that it was cut off halfway. */
  giveUp(companyId: CompanyId, ideaId: string): Promise<void>;
}

/** More than this waiting would overwhelm the owner. */
const MAX_WAITING = 5;
const MAX_PAST = 100;

export function createIdeas(db: Db): Ideas {
  const inState = (companyId: CompanyId, status: IdeaStatus) =>
    and(eq(ideas.companyId, companyId), eq(ideas.status, status));

  return {
    async suggest(companyId, idea) {
      return db.forCompany(companyId, async (tx) => {
        const [waiting] = await tx
          .select({ count: count() })
          .from(ideas)
          .where(inState(companyId, "proposed"));
        if ((waiting?.count ?? 0) >= MAX_WAITING) return "too-many";
        const saved = await tx
          .insert(ideas)
          .values({ companyId, ...idea })
          .onConflictDoNothing()
          .returning({ id: ideas.id });
        return saved.length > 0 ? "saved" : "known";
      });
    },
    past: (companyId) =>
      db.forCompany(companyId, (tx) =>
        tx
          .select({ topic: ideas.topic, noticed: ideas.noticed, status: ideas.status })
          .from(ideas)
          .where(eq(ideas.companyId, companyId))
          .orderBy(desc(ideas.createdAt))
          .limit(MAX_PAST),
      ),
    async next(companyId, status) {
      const [idea] = await db.forCompany(companyId, (tx) =>
        tx
          .select({
            id: ideas.id,
            topic: ideas.topic,
            noticed: ideas.noticed,
            evidence: ideas.evidence,
            why: ideas.why,
            action: ideas.action,
          })
          .from(ideas)
          .where(inState(companyId, status))
          .orderBy(asc(ideas.createdAt))
          .limit(1),
      );
      return idea ?? null;
    },
    async giveUp(companyId, ideaId) {
      await db.forCompany(companyId, (tx) =>
        tx
          .update(ideas)
          .set({ status: "failed" })
          .where(and(inState(companyId, "doing"), eq(ideas.id, ideaId))),
      );
    },
  };
}
