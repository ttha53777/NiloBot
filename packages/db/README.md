# @nilobot/db

Database schema, migrations and connection. Business rules live in the package that owns
them, for example budgets in `policy`.

- Every business table has a required `company_id`. A test checks this.
- After changing `src/schema.ts`, run `pnpm --filter @nilobot/db generate` and commit the
  new migration. Never edit a migration that has been merged.
- `@nilobot/db/testing` gives a test its own throwaway database.
