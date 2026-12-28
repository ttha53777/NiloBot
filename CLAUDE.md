# CLAUDE.md

Guidance for AI coding agents working in this repository.

## Project

NiloBot is a proactive, autonomous AI employee for businesses. Read these before making
design decisions:

- `docs/vision.md`: what we build and for whom
- `docs/principles.md`: **frictionless-first** and the complexity budget
- `docs/architecture.md`: layers and the repository map
- `docs/adr/`: decisions already made

Current phase: **0 (foundations)**. Packages are placeholders.

## Rules

- **Complexity budget:** every feature, ADR and design doc must say what the business
  owner sees and has to decide. Prefer good defaults to new settings. Owners never see
  MCP, APIs, model names, prompts or workflows.
- **Inference:** only `packages/inference` may import model vendor SDKs. Callers request
  a task class (`reasoning`, `fast`, `embedding`, ...), never a model name.
- **Side effects:** every external action goes through the policy gate (`packages/policy`)
  and writes an audit record (`packages/audit`).
- **Durability:** background work uses `packages/runtime` abstractions; side-effecting
  steps must be idempotent.
- **Tenancy:** all business data is scoped per company. Credentials never enter model context.
- New lasting decisions get an ADR (`docs/adr/0000-template.md`).

## Tooling

- pnpm workspaces, TypeScript strict, Node 22+.
- `pnpm check` runs everything CI runs except the Postgres check: formatting, types, lint, tests.
  Individually: `pnpm typecheck`, `pnpm build`, `pnpm lint`, `pnpm test`; `pnpm format` fixes.
- `tooling/boundaries.mjs` sets which packages may depend on which. Tests enforce it.
  Don't widen it just to make an import work.
- `docker compose up -d` starts Postgres + pgvector.
