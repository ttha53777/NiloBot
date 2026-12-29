// The policy gate (ADR-0004, ADR-0013). Changing something outside NiloBot starts here, and only
// with an idea that the owner said yes to.
import { record } from "@nilobot/audit";
import type { CompanyId, IdeaAction } from "@nilobot/core";
import { ideas, type Db } from "@nilobot/db";
import { and, eq, sql } from "drizzle-orm";

export type Outcome =
  | { status: "done"; result: string }
  /** It may still have happened, for example if only the answer got lost. */
  | { status: "failed" }
  /** Someone already answered this idea. */
  | { status: "answered" };

export interface Gate {
  /**
   * The owner said yes. Does exactly what was saved with the idea, at most once: if we crash
   * halfway it is not repeated, because it may already have happened. `act` returns what to tell
   * the owner.
   */
  carryOut(
    companyId: CompanyId,
    ideaId: string,
    act: (action: IdeaAction) => Promise<string>,
  ): Promise<Outcome>;
  /** The owner said no. */
  decline(companyId: CompanyId, ideaId: string): Promise<void>;
}

export function createGate(db: Db): Gate {
  /** Answers an idea that nobody answered yet. Null if someone did. */
  const answer = (companyId: CompanyId, ideaId: string, status: "doing" | "declined") =>
    db.forCompany(companyId, async (tx) => {
      const [idea] = await tx
        .update(ideas)
        .set({ status, answeredAt: sql`now()` })
        .where(
          and(eq(ideas.companyId, companyId), eq(ideas.id, ideaId), eq(ideas.status, "proposed")),
        )
        .returning({ action: ideas.action });
      if (!idea) return null;
      const { kind } = idea.action;
      const event = status === "doing" ? "action.started" : "idea.declined";
      const isNew = await record(tx, companyId, { event, subject: ideaId, detail: { kind } });
      if (!isNew) throw new Error("This idea was already carried out");
      return idea.action;
    });

  const finish = (
    companyId: CompanyId,
    ideaId: string,
    status: "done" | "failed",
    detail: Record<string, unknown> = {},
  ) =>
    db.forCompany(companyId, async (tx) => {
      await tx
        .update(ideas)
        .set({ status })
        .where(and(eq(ideas.companyId, companyId), eq(ideas.id, ideaId)));
      const event = status === "done" ? "action.finished" : "action.failed";
      await record(tx, companyId, { event, subject: ideaId, detail });
    });

  return {
    async carryOut(companyId, ideaId, act) {
      const action = await answer(companyId, ideaId, "doing");
      if (!action) return { status: "answered" };
      let result: string;
      try {
        result = await act(action);
      } catch (error) {
        console.error(`Idea ${ideaId} failed:`, error);
        const reason = error instanceof Error ? error.name : "Unknown";
        await finish(companyId, ideaId, "failed", { reason });
        return { status: "failed" };
      }
      await finish(companyId, ideaId, "done");
      return { status: "done", result };
    },
    async decline(companyId, ideaId) {
      await answer(companyId, ideaId, "declined");
    },
  };
}
