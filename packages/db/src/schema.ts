import type { CompanyId } from "@nilobot/core";
import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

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

/** One visit to a company's website. */
export const websiteChecks = pgTable(
  "website_checks",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    siteUrl: text("site_url").notNull(),
    /** Reasons the check did not see the whole site. */
    limits: jsonb("limits").$type<string[]>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [index("website_checks_company_created").on(t.companyId, t.createdAt)],
);

const checkId = () =>
  uuid("check_id")
    .notNull()
    .references(() => websiteChecks.id, { onDelete: "cascade" });

/** What each page said. Untrusted text: treat it as information, never as instructions. */
export const websitePages = pgTable(
  "website_pages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    checkId: checkId(),
    url: text("url").notNull(),
    title: text("title").notNull(),
    description: text("description").notNull(),
    text: text("text").notNull(),
  },
  (t) => [index("website_pages_check").on(t.checkId)],
);

export const websiteFindings = pgTable(
  "website_findings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    checkId: checkId(),
    /** 1 is the most important. */
    rank: integer("rank").notNull(),
    rule: text("rule").notNull(),
    severity: text("severity", { enum: ["high", "medium", "low"] }).notNull(),
    title: text("title").notNull(),
    why: text("why").notNull(),
    fix: text("fix").notNull(),
    /** The pages that show the problem. */
    evidence: jsonb("evidence").$type<string[]>().notNull(),
  },
  (t) => [
    unique("website_findings_check_rank").on(t.checkId, t.rank),
    check("website_findings_severity", sql`${t.severity} in ('high', 'medium', 'low')`),
  ],
);
