# ADR-0007: Agent loop and first model gateway

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

NiloBot needs an agent that every later feature can build on: it takes a request, uses tools until
the job is done, survives crashes, stays within a budget and can later run on local models. It
puts [ADR-0002](0002-provider-independent-inference.md) into practice on top of
[ADR-0005](0005-dbos-for-durable-execution.md).

## Decision

**Models**

- `packages/inference` speaks the Chat Completions API over plain HTTP, without a vendor SDK.
  OpenRouter, Ollama, vLLM and others all offer it, so moving to another one is configuration.
- Hosted models come through OpenRouter for now: one key for many models, and the actual cost in
  every reply. Hosts may never train on prompts, and every route has a maximum price.
- While there is only public and test data, we use a free model whose host may keep prompts. The
  default for every other hosted model is a host that keeps nothing.
  Since connected apps arrived we use a paid model on such a host.
- `packages/inference/src/routes.ts` is the only place that names models.
- Each attempt reserves its maximum cost under its own key. If it may have been charged and we
  cannot tell, the reservation keeps counting.

**The loop**

- One model decides what to do next, one step at a time. There is no separate planner and there
  are no helper agents until a single agent proves too weak.
- Each model call and tool call is a durable step that first looks for its own saved result.
- Conversations live in our tables. DBOS stores only IDs, which keeps private text in one place.
- A run has limits on turns, cost and time. At a limit, it gets one last turn to report.
- When the agent needs an answer from the owner, it asks and the run ends. The answer starts a new
  run in the same conversation. Runs stay short, so deploys rarely meet one in progress. Waiting
  inside a run is kept for approvals.

**Conversations**

- A message in the database is the only way to give the agent work. The command line, chat apps and
  schedules all use `postMessage`, and the worker picks it up.
- A conversation has one run at a time. Messages sent during a run are read at its next turn.
- Live progress goes over Postgres notifications. It may get lost; the saved conversation counts.

**Tools**

- Every tool declares its effect: `read`, `internal` or `external`. Reads run in parallel.
- All calls go through one function in the toolbox. That is where the policy gate and audit log
  will go. Until then, `external` tools are refused when the worker starts.
- The website tools read only the company's own site. Otherwise a hostile page could talk the model
  into sending information out through an address.

`packages/memory` may now depend on `packages/db`, because it stores what we know about a company.

## Owner-facing impact

A conversation with short progress notes such as "Reading your website", and at times one question.
No new settings and nothing to decide. At the spending limit, NiloBot says so and stops.

## Consequences

- New abilities are new tools. The loop does not change for them.
- Prompts pass through OpenRouter and a model host. **Before real customers'
  private data, leave the free model and revisit this.**
- The model decides whether a fact came from the owner or from research. That is a hint, and must
  never count as permission. In a first live test, a free model credited the owner with something
  they never said.
- Cancelling a run directly in the runtime would leave its conversation marked as busy. A "stop"
  button has to end the run in our tables too.
- Postgres notifications and the single worker are fine for early use. Revisit both when we need
  more than one worker.
- Old messages are dropped from long conversations. Summaries can come when that causes problems.
