# ADR-0005: DBOS for durable execution

- **Status:** Accepted
- **Date:** 2026-12-27

## Context

ADR-0003 calls for durable workflows on Postgres behind a narrow interface. Writing our own
checkpointing on a job queue is easy to get subtly wrong.

## Decision

- Use [DBOS](https://docs.dbos.dev) (MIT licensed), a library that saves workflow progress in
  our Postgres database, in its own `dbos` schema. There is no extra service to run.
- Only `packages/runtime` uses it. Everything else uses our interface: start, step, sleep,
  wait for signal, schedule.
- Fix the workflow version and worker ID instead of using the DBOS defaults. DBOS resumes only
  runs that match both, and by default the version changes when a deploy adds a workflow. We
  confirmed that this strands runs in progress.
- Run one worker process at a time.

We tested this by killing a worker while it waited for an approval and in the middle of a step,
then adding a workflow before the last restart. The run finished. The test is
`packages/runtime/src/crash.test.ts`.

## Owner-facing impact

None.

## Consequences

- A step interrupted by a crash runs again. Steps with side effects must be idempotent.
- With a fixed version, changing the steps of a workflow can break its runs in progress.
  Register the changed workflow under a new name and keep the old one until its runs finish.
- Starting a second worker makes both run the same unfinished work, so deploys must stop the
  old worker before starting the new one. **Revisit before we need more than one worker:** each
  would need its own ID, plus a way to take over runs from a worker that is gone for good.
- Workflow inputs and step results are stored in the `dbos` schema, so they must not contain
  credentials. Company isolation has to cover that schema too.
