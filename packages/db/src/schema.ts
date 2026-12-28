import type { CompanyId } from "@nilobot/core";
import { sql } from "drizzle-orm";
import { bigint, check, index, pgTable, text, timestamp, unique, uuid } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Put this on every business table. A test fails if one is missing it. */
const companyId = () =>
  uuid("company_id")
    .$type<CompanyId>()
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").$type<CompanyId>().primaryKey().defaultRandom(),
    websiteUrl: text("website_url").notNull(),
    /** Millionths of a US dollar. The default is $20. */
    monthlySpendCapMicros: bigint("monthly_spend_cap_micros", { mode: "number" })
      .notNull()
      .default(20_000_000),
    createdAt: createdAt(),
  },
  (t) => [check("companies_cap_not_negative", sql`${t.monthlySpendCapMicros} >= 0`)],
);

/** Money reserved or spent on a company's behalf. Use it through @nilobot/policy. */
export const spendEntries = pgTable(
  "spend_entries",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    key: text("key").notNull(),
    purpose: text("purpose").notNull(),
    status: text("status", { enum: ["reserved", "settled", "released"] }).notNull(),
    /** The estimate while reserved, then the actual cost once settled. */
    amountMicros: bigint("amount_micros", { mode: "number" }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("spend_entries_company_key").on(t.companyId, t.key),
    index("spend_entries_company_created").on(t.companyId, t.createdAt),
    check("spend_entries_amount_not_negative", sql`${t.amountMicros} >= 0`),
    check("spend_entries_status", sql`${t.status} in ('reserved', 'settled', 'released')`),
  ],
);
