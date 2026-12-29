# ADR-0006: Minimal database and spending cap first

- **Status:** Accepted. Isolation is now in the database, see [ADR-0014](0014-company-isolation.md)
- **Date:** 2026-12-27

## Context

The full policy gate, approvals and database-enforced isolation are not needed to prove the
first feature, "website in, insights out". It only reads public pages and calls a model. A few
things are cheap now and expensive to add later, or cost real money if missing.

## Decision

- `packages/db` owns the schema and migrations, using Drizzle with SQL migrations.
- Every business table has a required `company_id`. A test fails otherwise.
- Each company has a monthly spending cap, $20 by default, in calendar months (UTC). Money is
  reserved before a paid call and settled after it. Reservations that are never settled keep
  counting, because the money may have been spent.
- URLs that people type are fetched only with `fetchPublicUrl`, which refuses private and
  internal addresses at connection time, including after redirects.
- The policy gate, approvals, full audit log and Postgres row-level security come later, but
  before NiloBot stores a real customer's private data, connects to their apps, or changes
  anything outside itself.

## Owner-facing impact

Nothing yet. The cap later appears as the "Monthly limit" on the Boundaries page, already set.

## Consequences

- Until row-level security exists, only application code keeps companies apart.
- The local database user is a superuser, which row-level security does not restrict. The app
  will need its own restricted user.
- The cap is per company. Limits per visitor and across all companies are needed before the
  product is open to the public.
