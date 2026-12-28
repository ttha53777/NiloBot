# ADR-0001: TypeScript monorepo with pnpm workspaces

- **Status:** Proposed
- **Date:** 2026-12-27

## Context

We need a web app, an API, background workers, a local node agent and several shared
libraries. A small team benefits from one language, shared types across the stack and
atomic changes across packages.

## Decision

- One repository with `apps/*` and `packages/*`, managed by pnpm workspaces.
- TypeScript (strict) everywhere by default. A component may use Python if a specific ML
  or local-inference need requires it; it then lives in its own folder with a typed API
  boundary.
- Node.js 22 LTS or newer (`.nvmrc`).

## Owner-facing impact

None.

## Consequences

- Shared domain types (`packages/core`) keep the API, worker and UI consistent.
- Some ML tooling is Python-first; we accept a polyglot boundary where it is needed.
- Add a build orchestrator (for example Turborepo) once build times justify it.
