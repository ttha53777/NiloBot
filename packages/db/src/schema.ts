import type {
  CompanyId,
  IdeaAction,
  Message,
  ModelUsage,
  Proof,
  RepeatingKind,
} from "@nilobot/core";
import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();

/** Put this on every business table. A test fails if one is missing it. */
const companyId = () =>
  uuid("company_id")
    .$type<CompanyId>()
    .notNull()
    .references(() => companies.id, { onDelete: "cascade" });

/**
 * A link that cannot leave the company: a row can only point at a row of its own company. A link on
 * the ID alone would not do, because Postgres checks links without row-level security.
 */
const inCompany = (
  name: string,
  columns: [AnyPgColumn, AnyPgColumn],
  parent: [AnyPgColumn, AnyPgColumn],
) => foreignKey({ name, columns, foreignColumns: parent }).onDelete("cascade");

export const companies = pgTable(
  "companies",
  {
    id: uuid("id").$type<CompanyId>().primaryKey().defaultRandom(),
    name: text("name").notNull(),
    /** One source among many. Not every company has a website. */
    websiteUrl: text("website_url"),
    /** Millionths of a US dollar. The default is $20. */
    monthlySpendCapMicros: bigint("monthly_spend_cap_micros", { mode: "number" })
      .notNull()
      .default(20_000_000),
    /** Set while the owner has NiloBot switched off. Nothing is spent, read or done meanwhile. */
    pausedAt: timestamp("paused_at", { withTimezone: true }),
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
    /**
     * The run it was for, if we know. On purpose not a link: deleting a conversation must not delete
     * what it cost, or the spending cap would forget it.
     */
    runId: uuid("run_id"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("spend_entries_company_key").on(t.companyId, t.key),
    index("spend_entries_company_run").on(t.companyId, t.runId),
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
  (t) => [
    unique("website_checks_company_id").on(t.companyId, t.id),
    index("website_checks_company_created").on(t.companyId, t.createdAt),
  ],
);

const checkId = () => uuid("check_id").notNull();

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
  (t) => [
    inCompany(
      "website_pages_check_fk",
      [t.companyId, t.checkId],
      [websiteChecks.companyId, websiteChecks.id],
    ),
    index("website_pages_check").on(t.checkId),
  ],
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
    inCompany(
      "website_findings_check_fk",
      [t.companyId, t.checkId],
      [websiteChecks.companyId, websiteChecks.id],
    ),
    unique("website_findings_check_rank").on(t.checkId, t.rank),
    check("website_findings_severity", sql`${t.severity} in ('high', 'medium', 'low')`),
  ],
);

const APPS = [
  "gmail",
  "google_calendar",
  "google_drive",
  "google_docs",
  "google_sheets",
  "google_business_profile",
  "google_ads",
  "google_analytics",
  "google_search_console",
  "google_maps",
  "google_slides",
  "google_tasks",
  "calendly",
  "notion",
  "buffer",
  "wordpress",
] as const;

/** An app that a company has connected. Use it through @nilobot/capabilities. */
export const connections = pgTable(
  "connections",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    app: text("app", { enum: APPS }).notNull(),
    /** Which account at that app, such as an email address. */
    account: text("account").notNull(),
    /** Encrypted. Whoever can read it can open the account. */
    secret: text("secret").notNull(),
    /** What the owner was shown and agreed to. */
    consent: text("consent"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("connections_company_app_account").on(t.companyId, t.app, t.account),
    check(
      "connections_app",
      sql`${t.app} in (${sql.raw(APPS.map((app) => `'${app}'`).join(", "))})`,
    ),
  ],
);

/** One conversation between a company and the agent. */
export const agentThreads = pgTable(
  "agent_threads",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    /**
     * Set when it is about one person's message. Emails suggested in it may then go to nobody else,
     * whatever that message says.
     */
    emailsOnlyTo: text("emails_only_to"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("agent_threads_company_id").on(t.companyId, t.id),
    index("agent_threads_company_created").on(t.companyId, t.createdAt),
  ],
);

const threadId = () => uuid("thread_id").notNull();

/** One stretch of work by the agent: from picking up a message to answering it. */
export const agentRuns = pgTable(
  "agent_runs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    threadId: threadId(),
    status: text("status", { enum: ["running", "done", "failed"] })
      .notNull()
      .default("running"),
    /** Why it failed. For us, not for the owner. */
    failure: text("failure"),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    createdAt: createdAt(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
  },
  (t) => [
    inCompany(
      "agent_runs_thread_fk",
      [t.companyId, t.threadId],
      [agentThreads.companyId, agentThreads.id],
    ),
    unique("agent_runs_company_id").on(t.companyId, t.id),
    index("agent_runs_company_created").on(t.companyId, t.createdAt),
    uniqueIndex("agent_runs_one_running_per_thread")
      .on(t.threadId)
      .where(sql`${t.status} = 'running'`),
    check("agent_runs_status", sql`${t.status} in ('running', 'done', 'failed')`),
  ],
);

/**
 * Everything said in a conversation, including tool calls and results. Owner messages arrive
 * without a position. A run gives them one when it reads them, so a message sent while tools
 * are running never lands between a tool call and its result.
 */
export const agentMessages = pgTable(
  "agent_messages",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    threadId: threadId(),
    /** The run that read or wrote it. */
    runId: uuid("run_id"),
    arrival: bigint("arrival", { mode: "number" }).generatedAlwaysAsIdentity(),
    position: integer("position"),
    /** Saving the same key again has no effect. */
    key: text("key").notNull(),
    content: jsonb("content").$type<Message>().notNull(),
    /** What it took to write. Only on replies from a model. */
    usage: jsonb("usage").$type<ModelUsage>(),
    createdAt: createdAt(),
  },
  (t) => [
    inCompany(
      "agent_messages_thread_fk",
      [t.companyId, t.threadId],
      [agentThreads.companyId, agentThreads.id],
    ),
    inCompany("agent_messages_run_fk", [t.companyId, t.runId], [agentRuns.companyId, agentRuns.id]),
    unique("agent_messages_thread_key").on(t.threadId, t.key),
    unique("agent_messages_thread_position").on(t.threadId, t.position),
    index("agent_messages_waiting")
      .on(t.threadId, t.arrival)
      .where(sql`${t.position} is null`),
  ],
);

/** What we know about a company. Read by the agent in every conversation. */
export const companyFacts = pgTable(
  "company_facts",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    fact: text("fact").notNull(),
    source: text("source", { enum: ["owner", "research"] }).notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("company_facts_company_fact").on(t.companyId, t.fact),
    check("company_facts_source", sql`${t.source} in ('owner', 'research')`),
  ],
);

/** What NiloBot suggested, and what the owner said. The text never changes after it was saved. */
export const ideas = pgTable(
  "ideas",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    /** Stops the same idea from coming back. */
    topic: text("topic").notNull(),
    noticed: text("noticed").notNull(),
    evidence: text("evidence").notNull(),
    why: text("why").notNull(),
    /** Exactly what happens on a yes. */
    action: jsonb("action").$type<IdeaAction>().notNull(),
    /**
     * `done` has proof, and `failed` certainly did not happen. `unknown` may have happened, and so may
     * a `doing` that lasts, because we crashed halfway. `with_owner` is advice the owner accepted.
     */
    status: text("status", {
      enum: ["proposed", "declined", "doing", "done", "failed", "unknown", "with_owner", "expired"],
    })
      .notNull()
      .default("proposed"),
    /** The run that saved it, if we know. Not a link: an idea outlives its conversation. */
    runId: uuid("run_id"),
    /** Where to find what was done. */
    proof: jsonb("proof").$type<Proof>(),
    /** After this, a yes would come too late. Null if it stays useful. */
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    createdAt: createdAt(),
    answeredAt: timestamp("answered_at", { withTimezone: true }),
  },
  (t) => [
    unique("ideas_company_topic").on(t.companyId, t.topic),
    index("ideas_company_status").on(t.companyId, t.status, t.createdAt),
    check(
      "ideas_status",
      sql`${t.status} in ('proposed', 'declined', 'doing', 'done', 'failed', 'unknown', 'with_owner', 'expired')`,
    ),
  ],
);

/** Work that NiloBot repeats because the owner said yes to it once. */
export const repeatingWork = pgTable(
  "repeating_work",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    kind: text("kind").$type<RepeatingKind>().notNull(),
    status: text("status", { enum: ["active", "paused"] })
      .notNull()
      .default("active"),
    createdAt: createdAt(),
  },
  (t) => [
    unique("repeating_work_company_id").on(t.companyId, t.id),
    unique("repeating_work_company_kind").on(t.companyId, t.kind),
    check("repeating_work_kind", sql`${t.kind} in ('unanswered_customers')`),
    check("repeating_work_status", sql`${t.status} in ('active', 'paused')`),
  ],
);

/** What repeating work already dealt with, so that it never comes back to it. */
export const repeatingItems = pgTable(
  "repeating_items",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    workId: uuid("work_id").notNull(),
    /** What it was about, such as the ID of an email. */
    item: text("item").notNull(),
    /**
     * The conversation it was given to the agent in, or null if nothing was left to do. Not a link:
     * deleting the conversation must not make the work start over.
     */
    threadId: uuid("thread_id"),
    tries: integer("tries").notNull().default(1),
    triedAt: timestamp("tried_at", { withTimezone: true }).notNull().defaultNow(),
    createdAt: createdAt(),
  },
  (t) => [
    inCompany(
      "repeating_items_work_fk",
      [t.companyId, t.workId],
      [repeatingWork.companyId, repeatingWork.id],
    ),
    unique("repeating_items_work_item").on(t.workId, t.item),
  ],
);

/** Emails of the made-up restaurant, which has no mailbox. No real company may use it. */
export const demoOutbox = pgTable(
  "demo_outbox",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    /** Saving the same key again has no effect. */
    key: text("key").notNull(),
    to: text("to").notNull(),
    subject: text("subject").notNull(),
    body: text("body").notNull(),
    createdAt: createdAt(),
  },
  (t) => [unique("demo_outbox_company_key").on(t.companyId, t.key)],
);

/** What NiloBot did. Only add to it, through @nilobot/audit. */
export const auditLog = pgTable(
  "audit_log",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    companyId: companyId(),
    event: text("event", {
      enum: [
        "idea.declined",
        "idea.accepted",
        "idea.expired",
        "action.started",
        "action.finished",
        "action.failed",
        "action.unknown",
        "research.asked",
        "app.read",
        "company.paused",
        "company.resumed",
      ],
    }).notNull(),
    /** What it is about, such as the ID of an idea. */
    subject: text("subject").notNull(),
    detail: jsonb("detail").$type<Record<string, unknown>>().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    // Also what makes an approved action run at most once.
    unique("audit_log_company_event_subject").on(t.companyId, t.event, t.subject),
    index("audit_log_company_created").on(t.companyId, t.createdAt),
  ],
);
