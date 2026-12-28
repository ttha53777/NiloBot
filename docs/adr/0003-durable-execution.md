# ADR-0003: Durable background execution

- **Status:** Accepted. The first implementation is [ADR-0005](0005-dbos-for-durable-execution.md).
- **Date:** 2026-12-27

## Context

Tasks run for minutes to weeks, wait on approvals, call unreliable third-party APIs and
must survive restarts. The system has to recover without the owner noticing.

## Decision

- Model every task as a **durable workflow** with checkpointed steps, behind a narrow
  interface in `packages/runtime` (start, step, sleep, wait-for-signal, schedule).
- First implementation: a Postgres-backed job queue (no extra infrastructure; simple
  self-hosting).
- Re-evaluate a dedicated durable-execution engine (for example Temporal) when workflow
  complexity or scale outgrows the queue.
- Every step that has a side effect must be idempotent (it uses an idempotency key).

## Owner-facing impact

None. Failures appear only when the owner's action is needed.

## Consequences

- One database to run and back up early on.
- Workflow code must stay deterministic and replayable, whichever engine is used.
