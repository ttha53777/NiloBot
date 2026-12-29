# ADR-0015: Our own loop does the thinking, Hermes is optional

- **Status:** Proposed. In use on the branch `experiment/unified-agent-runtime`. Would replace decision 9 of
  [ADR-0012](0012-hermes-as-the-agent.md), and needs a yes from the whole team before it is merged
- **Date:** 2026-12-29

## Context

ADR-0012 moved the agent to Hermes, with two containers per company. We compared it with our own loop on the
made-up restaurant, five runs each on the same paid model
([results](../plans/unified-agent-experiment.md#what-a2-showed)). Quality was close. Hermes made fewer mistakes
with facts. Our loop was faster, a little cheaper, continues after a crash and needs no containers.

## Decision

1. **Our own loop is the default,** also for the made-up restaurant and the daily review.
2. **Hermes stays,** for the company in `HERMES_COMPANY`. Nothing of it is removed until we decide about web
   research, which our loop cannot do yet.
3. **Our code tells the owner that an idea was saved,** not the model. In one run the model said so without having
   saved one.
4. **A run saves at most one idea,** so a daily review never brings more. The database is what counts, not an
   instruction.
5. **One review per company per day,** in UTC. For now only the made-up restaurant gets one.

## Owner-facing impact

At most one new idea a day without asking, or none. Nothing to configure.

## Consequences

- One process serves every company, which is simpler and cheaper to run than two containers each.
- We maintain the loop ourselves, and web research is still missing from it.
- The comparison was small and the restaurant is easy. If a harder one shows that Hermes is clearly more accurate,
  we look at this again.
