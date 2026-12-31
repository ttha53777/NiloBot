# CLAUDE.md

Guidance for AI coding agents working in this repository.

## Project

NiloBot is a proactive, autonomous AI employee for businesses. Read these before making
design decisions:

- `docs/vision.md`: what we build and for whom
- `docs/principles.md`: **frictionless-first** and the complexity budget
- `docs/architecture.md`: layers and the repository map
- `docs/adr/`: decisions already made

NiloBot is always looking for ways to help. It suggests, the owner gives the go-ahead, and it does
the work. It must never overwhelm the owner: see the attention budget in `docs/principles.md`.

The product connects to whatever a company runs on, understands the business and acts on it. Every
company uses different apps, so never assume a particular one. Many have no website.

Current phase: **1 (a working agent)**, see `docs/roadmap.md`. Working so far: `core`, `db`, `runtime`, the
spending cap in `policy`, reading public websites and connecting apps read-only, through their vendors' own MCP servers, Google's included (ADR-0011, ADR-0017), and Google Ads, Analytics and Search Console through Composio (ADR-0010), in `capabilities`, the model gateway in
`inference`, saved facts in `memory`, and in `agent` the agent loop (ADR-0007) and the rule-based
website check. Other packages are placeholders. Our own loop is the agent (ADR-0015, proposed on this branch).
Hermes, two containers per company (ADR-0012), is optional: an office with private data and no internet, and a
researcher the other way around. Only the company in `HERMES_COMPANY` uses it. Both save ideas, and the owner's
yes carries them out through the gate (ADR-0013). The made-up restaurant gets a review by itself every day.
After a yes, NiloBot also keeps writing replies for its customers who got no answer, each with its own yes (ADR-0016).

## Rules

- **Complexity budget:** every feature, ADR and design doc must say what the business
  owner sees and has to decide. Prefer good defaults to new settings. Owners never see
  MCP, APIs, model names, prompts or workflows.
- **Inference:** only `packages/inference` may import model vendor SDKs. Callers request
  a task class (`reasoning`, `fast`, `embedding`, ...), never a model name.
- **Agent abilities:** add a tool (`packages/agent/src/tools`) with an honest `effect`; don't
  change the loop. Give the agent work only through `postMessage`.
- **Side effects:** every external action goes through the policy gate (`packages/policy`)
  and writes an audit record (`packages/audit`). `createGate().carryOut` carries out ideas. `createReadGate` admits and
  logs every read of a connected app (ADR-0018). The owner's pause stops both, and all model calls.
  *Temporary exception until the gate exists:* reading public web pages through
  `fetchPublicUrl` or `crawlSite`, and model calls through `createInference`, which reserves money first. Nothing else.
  Reading the founder's own apps through `LinkedApps` and `VendorApps`, on their own computer, is
  also allowed (ADR-0010, ADR-0011).
  The Hermes researcher's browser and terminal are a separate exception (ADR-0012). They reach the internet
  only through `startPublicProxy`. Never give the office a way to the internet, the researcher private
  data, or either one an app login.
  A complete gate must land before NiloBot stores a real customer's private data, connects to their
  apps, or changes anything outside itself.
- **Durability:** background work uses `packages/runtime` abstractions; side-effecting
  steps must be idempotent.
- **Untrusted URLs:** fetch them only with `fetchPublicUrl` (`packages/capabilities`).
- **Tenancy:** all business data is scoped per company, and the database enforces it (ADR-0014).
  Query only inside `db.forCompany`. A new table needs a required `company_id`, links to other
  tables that include it, and a row-level security policy and grants in its migration.
  Credentials never enter model context.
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
