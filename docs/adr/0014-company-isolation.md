# ADR-0014: The database keeps companies apart

- **Status:** Accepted
- **Date:** 2026-12-29

## Context

ADR-0006 left isolation to application code and required it in the database before a real
customer's private data. The app signed in as a superuser, which row-level security does not
restrict, and a link between two tables checked only the ID, so a row could point into another
company's data.

## Decision

- The app signs in as `nilobot_app` (`DATABASE_URL`), a role that owns nothing. The owner of the
  tables (`DATABASE_ADMIN_URL`) applies migrations and runs DBOS. `migrateDatabase` refuses any
  other app role, and gives this one the password from `DATABASE_URL`.
- A table owner that is not a superuser needs `CREATEROLE`, or a `nilobot_app` made for it with
  `ADMIN OPTION`, so it can set that password.
- Every business table and `companies` has a row-level security policy on the setting
  `nilobot.company_id`. Without it, nothing is visible.
- `Db` offers no queries of its own. `forCompany` runs a transaction with the setting, so a query
  without a company does not type-check.
- Links between business tables include `company_id`. Postgres checks links without row-level
  security, so the policies alone would not stop them.
- The role gets only what the code does. It cannot change a spending cap, delete log or spending
  entries, or read the `dbos` schema.
- Two things cross companies, each a `SECURITY DEFINER` function: finding waiting messages, which
  returns IDs only, and finding or adding a company for the command line.

## Owner-facing impact

None.

## Consequences

- A query that forgets its company filter returns nothing from other companies.
- A new table needs a policy and grants in its own migration. Tests fail without a policy.
- This guards against mistakes in our queries, not against someone who controls the worker, which
  holds the admin address and may choose any company.
- DBOS keeps workflow inputs and step results in its own schema, without row-level security. The
  app role cannot read it. Workflow inputs there are IDs.
- Live replies go over one `NOTIFY` channel for all companies, and row-level security does not
  cover it. A web app must filter on the server and never give a browser database access.
- Finding a company by name remains unsafe for real customers, until there is sign-in.
