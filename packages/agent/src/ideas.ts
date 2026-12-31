// Ideas: what NiloBot noticed, and what it would do about it. The owner answers yes or no, and the
// policy gate carries out a yes (ADR-0013).
import type { CompanyId, IdeaAction, Proof } from "@nilobot/core";
import { agentRuns, agentThreads, ideas, type Db, type Tx } from "@nilobot/db";
import { and, asc, count, desc, eq, ne } from "drizzle-orm";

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

export interface AnsweredIdea {
  id: string;
  noticed: string;
  action: IdeaAction;
  status: IdeaStatus;
  /** Only when it is done. */
  proof: Proof | null;
  answeredAt: Date | null;
}

export type IdeaStatus = (typeof ideas.$inferSelect)["status"];

export interface Ideas {
  /** With `runId`, a run can save only one. Repeating the same one is fine. */
  suggest(
    companyId: CompanyId,
    idea: NewIdea,
    runId?: string,
  ): Promise<"saved" | "known" | "too-many" | "one-per-run" | "wrong-recipient">;
  /** Newest first. */
  past(companyId: CompanyId): Promise<{ topic: string; noticed: string; status: IdeaStatus }[]>;
  /** What the owner said yes or no to, and what came of it. The last answer comes first. */
  answered(companyId: CompanyId): Promise<AnsweredIdea[]>;
  /** The oldest one in this state. */
  next(companyId: CompanyId, status: IdeaStatus): Promise<Idea | null>;
}

/** More than this waiting would overwhelm the owner. */
const MAX_WAITING = 5;
const MAX_PAST = 100;
const MAX_ANSWERED = 50;

export function createIdeas(db: Db): Ideas {
  const inState = (companyId: CompanyId, status: IdeaStatus) =>
    and(eq(ideas.companyId, companyId), eq(ideas.status, status));

  return {
    async suggest(companyId, idea, runId) {
      return db.forCompany(companyId, async (tx) => {
        const { action } = idea;
        if (action.kind === "email_draft" && !(await mayWriteTo(tx, companyId, action.to, runId))) {
          return "wrong-recipient";
        }
        if (runId) {
          const [mine] = await tx
            .select({ topic: ideas.topic })
            .from(ideas)
            .where(and(eq(ideas.companyId, companyId), eq(ideas.runId, runId)));
          if (mine) return mine.topic === idea.topic ? "saved" : "one-per-run";
        }
        const [waiting] = await tx
          .select({ count: count() })
          .from(ideas)
          .where(inState(companyId, "proposed"));
        if ((waiting?.count ?? 0) >= MAX_WAITING) return "too-many";
        const saved = await tx
          .insert(ideas)
          .values({ companyId, runId, ...idea })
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
    answered: (companyId) =>
      db.forCompany(companyId, (tx) =>
        tx
          .select({
            id: ideas.id,
            noticed: ideas.noticed,
            action: ideas.action,
            status: ideas.status,
            proof: ideas.proof,
            answeredAt: ideas.answeredAt,
          })
          .from(ideas)
          .where(and(eq(ideas.companyId, companyId), ne(ideas.status, "proposed")))
          .orderBy(desc(ideas.answeredAt))
          .limit(MAX_ANSWERED),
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
  };
}

/**
 * Whether the conversation leaves the recipient free, or names this one. Without a run we cannot tell
 * which conversation asks, so every one that is going on right now counts.
 */
async function mayWriteTo(
  tx: Tx,
  companyId: CompanyId,
  to: string,
  runId: string | undefined,
): Promise<boolean> {
  const asking = await tx
    .select({ only: agentThreads.emailsOnlyTo })
    .from(agentRuns)
    .innerJoin(agentThreads, eq(agentThreads.id, agentRuns.threadId))
    .where(
      and(
        eq(agentRuns.companyId, companyId),
        runId ? eq(agentRuns.id, runId) : eq(agentRuns.status, "running"),
      ),
    );
  return asking.every(({ only }) => only === null || only.toLowerCase() === to.toLowerCase());
}
