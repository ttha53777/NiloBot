# ADR-0016: Work that repeats after one yes

- **Status:** Proposed. In use on the branch `experiment/unified-agent-runtime`
- **Date:** 2026-12-31

## Context

NiloBot finds work and does it after a yes, once. Some work comes back: customers keep writing, and some get no
answer. The owner should not have to say each time that they want a reply written.

## Decision

1. **It starts with a yes, through the gate.** Repeating work is a kind of idea (`repeat`). Only our own code can
   offer it, once ever, and only after the owner said yes to a reply for someone who wrote. A model cannot.
2. **The yes covers looking and writing, not doing.** Every reply is an idea with a yes or no of its own.
3. **Code finds, the agent judges.** Every 15 minutes, code looks for people who waited a full day without an
   answer, up to two weeks back. That costs nothing. The agent then reads one message, and saves a reply or nothing.
4. **The database says whether it is on.** The check always runs and looks there first. So the command line can
   pause it without reaching into the worker, and a pause counts from the next check.
5. **Dealt with once.** Each message is remembered by its ID. Anyone who already got a reply suggested is skipped,
   whatever the owner answered. A failed attempt is repeated after an hour, three times at most.
6. **One person at a time,** and none while three ideas are waiting.
7. **The sender's words are never in the request to the agent.** It reads them with a tool, as information.
8. **A reply can only go to the person who wrote.** The conversation stores that address, and saving an idea with
   another one is refused in code, whatever the message or the model says.

For now only the made-up restaurant has a mailbox that NiloBot reads by itself. A real one needs the complete gate.

## Owner-facing impact

One question: shall I keep doing this? After that, replies to say yes or no to, at most three waiting. They can
pause and resume it.

## Consequences

- This brings more than the one idea a day of [ADR-0015](0015-our-own-loop-by-default.md), but only after a yes.
- A second kind of repeating work needs code for what to look for. We share more once there are two.
- After three failed attempts a person is skipped, and the owner's page says who.
- When Hermes asks, we do not know which conversation it is in. So while such a reply is being written, all of that
  company's emails are held to that address.
- A draft that is never sent does not come back as a reminder.
