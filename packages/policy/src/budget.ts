import type { CompanyId } from "@nilobot/core";
import { companies, spendEntries, type Db } from "@nilobot/db";
import { and, eq, gte, ne, sql } from "drizzle-orm";

export interface SpendRef {
  companyId: CompanyId;
  /**
   * Identifies one paid attempt. Reserving the same key again returns the first reservation,
   * so a resumed step does not reserve twice. A retry that pays again needs its own key.
   */
  key: string;
}

export interface ReserveRequest extends SpendRef {
  /** What the money is for, such as "inference". */
  purpose: string;
  /** The most this could cost, in millionths of a US dollar. */
  maxMicros: number;
  /** The run it is for, so we can tell what a task cost. */
  runId?: string | null | undefined;
}

export type ReserveResult =
  | { status: "reserved" }
  /** This key was already paid for, by an earlier run of the same step. */
  | { status: "already-settled" }
  | { status: "over-cap"; remainingMicros: number }
  /** The owner switched NiloBot off. */
  | { status: "paused" };

export interface Budget {
  /** Sets money aside. Only spend if this returns "reserved". */
  reserve(request: ReserveRequest): Promise<ReserveResult>;
  /** Records the actual cost. */
  settle(ref: SpendRef, actualMicros: number): Promise<void>;
  /** Gives a reservation back. Only call this when certain that nothing was charged. */
  release(ref: SpendRef): Promise<void>;
  /**
   * What a run cost so far, in millionths of a US dollar. What is not settled counts as the most it
   * could be.
   */
  spentOn(companyId: CompanyId, runId: string): Promise<number>;
}

/**
 * Enforces each company's monthly spending cap (calendar month, UTC). A reservation that is
 * never settled keeps counting, because after a crash the money may have been spent.
 */
export function createBudget(db: Db): Budget {
  return {
    async reserve({ companyId, key, purpose, maxMicros, runId = null }) {
      assertAmount(maxMicros);
      return db.forCompany(companyId, async (tx): Promise<ReserveResult> => {
        // The row lock makes reservations for one company take turns, so two tasks cannot
        // both spend the last dollar.
        const [company] = await tx
          .select({ cap: companies.monthlySpendCapMicros, pausedAt: companies.pausedAt })
          .from(companies)
          .where(eq(companies.id, companyId))
          .for("update");
        if (!company) throw new Error("Unknown company");
        if (company.pausedAt) return { status: "paused" };

        const [existing] = await tx
          .select({ status: spendEntries.status })
          .from(spendEntries)
          .where(and(eq(spendEntries.companyId, companyId), eq(spendEntries.key, key)));
        if (existing?.status === "reserved") return { status: "reserved" };
        if (existing?.status === "settled") return { status: "already-settled" };

        const [spent] = await tx
          .select({ total: sql`coalesce(sum(${spendEntries.amountMicros}), 0)`.mapWith(Number) })
          .from(spendEntries)
          .where(
            and(
              eq(spendEntries.companyId, companyId),
              ne(spendEntries.status, "released"),
              gte(spendEntries.createdAt, sql`date_trunc('month', now(), 'UTC')`),
            ),
          );
        const remainingMicros = Math.max(0, company.cap - (spent?.total ?? 0));
        if (maxMicros > remainingMicros) return { status: "over-cap", remainingMicros };

        const entry = { purpose, status: "reserved", amountMicros: maxMicros, runId } as const;
        await tx
          .insert(spendEntries)
          .values({ companyId, key, ...entry })
          .onConflictDoUpdate({
            target: [spendEntries.companyId, spendEntries.key],
            set: { ...entry, createdAt: sql`now()` },
          });
        return { status: "reserved" };
      });
    },

    async settle(ref, actualMicros) {
      assertAmount(actualMicros);
      await finish(db, ref, { status: "settled", amountMicros: actualMicros });
    },

    async release(ref) {
      await finish(db, ref, { status: "released" });
    },

    spentOn: (companyId, runId) =>
      db.forCompany(companyId, async (tx) => {
        const [spent] = await tx
          .select({ total: sql`coalesce(sum(${spendEntries.amountMicros}), 0)`.mapWith(Number) })
          .from(spendEntries)
          .where(
            and(
              eq(spendEntries.companyId, companyId),
              eq(spendEntries.runId, runId),
              ne(spendEntries.status, "released"),
            ),
          );
        return spent?.total ?? 0;
      }),
  };
}

async function finish(
  db: Db,
  { companyId, key }: SpendRef,
  change: { status: "settled" | "released"; amountMicros?: number },
): Promise<void> {
  const entry = and(eq(spendEntries.companyId, companyId), eq(spendEntries.key, key));
  const current = await db.forCompany(companyId, async (tx) => {
    const updated = await tx
      .update(spendEntries)
      .set(change)
      .where(and(entry, eq(spendEntries.status, "reserved")))
      .returning({ id: spendEntries.id });
    if (updated.length > 0) return change;

    // Repeating the same call is fine, since steps can run more than once.
    const [found] = await tx
      .select({ status: spendEntries.status })
      .from(spendEntries)
      .where(entry);
    return found;
  });
  if (current?.status !== change.status) {
    throw new Error(
      `Cannot mark spending as ${change.status}: it is ${current?.status ?? "not reserved"}`,
    );
  }
}

function assertAmount(micros: number): void {
  if (!Number.isSafeInteger(micros) || micros < 0) {
    throw new Error("Amounts must be whole, non-negative millionths of a dollar");
  }
}
