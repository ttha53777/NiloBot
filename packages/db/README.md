# @nilobot/db

Database schema, migrations and connection. Business rules live in the package that owns
them, for example budgets in `policy`.

- Every business table has a required `company_id` and a row-level security policy. Tests check
  this. A new table also needs grants for `nilobot_app`, and links that include `company_id`
  (ADR-0014).
- Query only inside `db.forCompany`.
- After changing `src/schema.ts`, run `pnpm --filter @nilobot/db generate` and commit the
  new migration. Never edit a migration that has been merged.
- `@nilobot/db/testing` gives a test its own throwaway database.
