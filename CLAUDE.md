# CLAUDE.md

Guidance for AI coding agents working in this repository.

## Project

NiloBot is a proactive, autonomous AI employee for businesses. Read these before making
design decisions:

- `docs/vision.md`: what we build and for whom
- `docs/principles.md`: **frictionless-first** and the complexity budget
- `docs/architecture.md`: layers and the repository map
- `docs/adr/`: decisions already made

Current phase: **1 (website in, insights out)**. Working so far: `core`, `db`, `runtime`, the
spending cap in `policy`, reading public websites in `capabilities`, and the rule-based website
check in `agent`. Other packages are placeholders.

## Rules

- **Complexity budget:** every feature, ADR and design doc must say what the business
  owner sees and has to decide. Prefer good defaults to new settings. Owners never see
  MCP, APIs, model names, prompts or workflows.
- **Inference:** only `packages/inference` may import model vendor SDKs. Callers request
  a task class (`reasoning`, `fast`, `embedding`, ...), never a model name.
- **Side effects:** every external action goes through the policy gate (`packages/policy`)
  and writes an audit record (`packages/audit`).
  *Temporary exception until the gate exists:* reading public web pages through
  `fetchPublicUrl` or `crawlSite`, and model calls that reserve money first with `createBudget`. Nothing else.
  The gate and database-enforced company isolation must land before NiloBot stores a real
  customer's private data, connects to their apps, or changes anything outside itself.
- **Durability:** background work uses `packages/runtime` abstractions; side-effecting
  steps must be idempotent.
- **Untrusted URLs:** fetch them only with `fetchPublicUrl` (`packages/capabilities`).
- **Tenancy:** all business data is scoped per company, and every business table has a
  required `company_id`. Credentials never enter model context.
- New lasting decisions get an ADR (`docs/adr/0000-template.md`).

## Tooling

- pnpm workspaces, TypeScript strict, Node 22+.
- `pnpm check` runs what CI runs: formatting, types, lint, tests. It needs Postgres running.
  Individually: `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm test`; `pnpm format` fixes.
- `tooling/boundaries.mjs` sets which packages may depend on which. Tests enforce it.
  Don't widen it just to make an import work.
- `docker compose up -d --wait` starts Postgres + pgvector.
- After changing `packages/db/src/schema.ts`: `pnpm --filter @nilobot/db generate`. Never edit a
  merged migration.
