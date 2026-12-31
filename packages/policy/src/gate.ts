// The policy gate (ADR-0004, ADR-0013). Changing something outside NiloBot starts here, and only
// with an idea that the owner said yes to.
import { record } from "@nilobot/audit";
import type { CompanyId, IdeaAction, Proof } from "@nilobot/core";
import { ideas, type Db } from "@nilobot/db";
import { and, eq, sql } from "drizzle-orm";
import { closeExpired } from "./expiry.js";
import { isPausedIn } from "./pause.js";

export type Outcome =
  | { status: "done"; proof: Proof }
  /** Advice. NiloBot did nothing: the rest is up to the owner. */
  | { status: "with-owner" }
  /** Something is missing first, and `needs` says what. Nothing happened and the idea stays open. */
  | { status: "blocked"; needs: string }
  /** Certain that nothing happened. */
  | { status: "failed" }
  /** It may have happened, for example if only the answer got lost. It is never repeated. */
  | { status: "unknown" }
  /** The yes came too late, so nothing happened. */
  | { status: "expired" }
  /** Someone already answered this idea. */
  | { status: "answered" };

/** Throw this from `perform` only when certain that nothing happened. */
export class NotDone extends Error {
  override name = "NotDone";
}

/** Does one kind of action. Only the gate may call it. */
export interface ActionHandler<Action> {
  /** What the owner has to do first, in plain words. Null when it can go ahead. */
  missing(companyId: CompanyId, action: Action): Promise<string | null>;
  /**
   * Does exactly what was saved. `NotDone` means it certainly did not happen. After any other error
   * nobody knows, so return only with proof. `key` is the same whenever this idea is carried out.
   */
  perform(companyId: CompanyId, action: Action, key: string): Promise<Proof>;
}

type Doable = Exclude<IdeaAction, { kind: "advice" }>;
export type ActionHandlers = {
  [Kind in Doable["kind"]]: ActionHandler<Extract<Doable, { kind: Kind }>>;
};

export interface Gate {
  /**
   * The owner said yes. Does exactly what was saved with the idea, at most once: if we crash
   * halfway it is not repeated, because it may already have happened.
   */
  carryOut(companyId: CompanyId, ideaId: string): Promise<Outcome>;
  /** The owner said no. */
  decline(companyId: CompanyId, ideaId: string): Promise<void>;
  /** For an idea that was cut off halfway. Call it only when nothing is working on it any more. */
  giveUp(companyId: CompanyId, ideaId: string): Promise<void>;
}

const PAUSED: Outcome = {
  status: "blocked",
  needs: "I am paused, so I do nothing right now. Switch me on again first.",
};

type Status = (typeof ideas.$inferSelect)["status"];
type Event = Parameters<typeof record>[2]["event"];

export function createGate(db: Db, handlers: ActionHandlers): Gate {
  /**
   * Moves an idea on and logs it, together. False if it was not in the state `from`. A pause stops
   * only what has not started yet.
   */
  const move = (
    companyId: CompanyId,
    ideaId: string,
    from: Status,
    to: Status,
    event: Event,
    { proof, detail = {} }: { proof?: Proof; detail?: Record<string, unknown> } = {},
  ) =>
    db.forCompany(companyId, async (tx) => {
      if (to === "doing" && (await isPausedIn(tx, companyId))) return "paused";
      const [idea] = await tx
        .update(ideas)
        .set({
          status: to,
          ...(proof && { proof }),
          ...(from === "proposed" && { answeredAt: sql`now()` }),
        })
        .where(and(eq(ideas.companyId, companyId), eq(ideas.id, ideaId), eq(ideas.status, from)))
        .returning({ action: ideas.action });
      if (!idea) return false;
      const { kind } = idea.action;
      const entry = { event, subject: ideaId, detail: { kind, ...detail } };
      const isNew = await record(tx, companyId, entry);
      if (!isNew) throw new Error(`This was already logged for the idea: ${event}`);
      return true;
    });

  return {
    async carryOut(companyId, ideaId) {
      const { idea, isPaused } = await db.forCompany(companyId, async (tx) => {
        const isPaused = await isPausedIn(tx, companyId);
        await closeExpired(tx, companyId);
        const [idea] = await tx
          .select({ action: ideas.action, status: ideas.status })
          .from(ideas)
          .where(and(eq(ideas.companyId, companyId), eq(ideas.id, ideaId)));
        return { idea, isPaused };
      });
      if (idea?.status === "expired") return { status: "expired" };
      if (idea?.status !== "proposed") return { status: "answered" };
      if (isPaused) return PAUSED;
      const { action } = idea; // It never changes after it was saved.

      if (action.kind === "advice") {
        return (await move(companyId, ideaId, "proposed", "with_owner", "idea.accepted"))
          ? { status: "with-owner" }
          : { status: "answered" };
      }

      // Each kind has the handler for exactly that kind, which TypeScript cannot follow here.
      const handler = handlers[action.kind] as ActionHandler<Doable>;
      const needs = await handler.missing(companyId, action);
      if (needs !== null) return { status: "blocked", needs };
      // `missing` can take a while, and the owner may have pressed pause in the meantime.
      const started = await move(companyId, ideaId, "proposed", "doing", "action.started");
      if (started === "paused") return PAUSED;
      if (!started) return { status: "answered" };

      let proof: Proof;
      try {
        proof = await handler.perform(companyId, action, `idea:${ideaId}`);
      } catch (error) {
        console.error(`Idea ${ideaId} did not finish:`, error);
        const reason = { detail: { reason: error instanceof Error ? error.name : "Unknown" } };
        if (error instanceof NotDone) {
          await move(companyId, ideaId, "doing", "failed", "action.failed", reason);
          return { status: "failed" };
        }
        await move(companyId, ideaId, "doing", "unknown", "action.unknown", reason);
        return { status: "unknown" };
      }
      await move(companyId, ideaId, "doing", "done", "action.finished", { proof });
      return { status: "done", proof };
    },

    async decline(companyId, ideaId) {
      await move(companyId, ideaId, "proposed", "declined", "idea.declined");
    },

    async giveUp(companyId, ideaId) {
      const reason = { detail: { reason: "Interrupted" } };
      await move(companyId, ideaId, "doing", "unknown", "action.unknown", reason);
    },
  };
}
