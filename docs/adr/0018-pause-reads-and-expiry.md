# ADR-0018: One pause switch, logged reads, and ideas that expire

- **Status:** Proposed. In use on the branch `experiment/unified-agent-runtime`. The second part of
  [ADR-0004](0004-autonomy-and-approval-model.md), after [ADR-0013](0013-ideas-and-the-first-gate.md)
- **Date:** 2026-12-31

## Context

The gate covered approved ideas only. Reading an app skipped it and left no trace, an old idea could still get a yes
long after its deadline, and nothing stopped NiloBot at once.

## Decision

1. **One switch per company pauses everything.** Three places look at it themselves: reserving money, which comes
   before every model call, carrying out an idea, and reading an app. So a new feature cannot forget it. The daily
   review and repeating work also skip their turn.
2. **What already started is finished.** An action that was under way when the owner pressed pause completes, so nothing is
   left half done. An agent stops at its next model call. Saying no is always possible.
3. **Every read of a connected app passes the gate,** because the only way to read one needs it. The read is logged
   first, and without a log entry there is no read. The log says which app, what kind of read and for which run, never
   what was searched for or found.
4. **Connecting an app is the permission to read it.** There is no second list of what is allowed. Which reads exist is
   fixed in our code for each app.
5. **An idea expires after two weeks,** or on the last day it is of use, if the agent knows one. The gate checks this
   itself. An expired topic does not come back: being ignored is an answer. The offer of repeating work stays,
   because it is made only once.
6. **What runs out first is asked first.**

## Owner-facing impact

One button that pauses NiloBot, and a date to answer by. Old ideas close by themselves. Nothing to configure.

## Consequences

- While paused, a question in the chat gets one sentence saying so, and costs nothing.
- If NiloBot is switched on again after 13:00 UTC, that day's review is skipped.
- Reading public websites is stopped by the pause only because the agent stops. It is not logged.
- Still missing from ADR-0004: levels of autonomy, approving several things at once, and offering to stop asking.
  Until then every action needs a yes, which is the safe default.
- **For the team to decide:** whether this counts as the complete gate that must exist before real customer data. We
  think it does as long as every action needs a yes.
