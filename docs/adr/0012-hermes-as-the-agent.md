# ADR-0012: Hermes Agent does the thinking, one per company

- **Status:** Accepted for the MVP. Replaces the loop in [ADR-0007](0007-agent-loop-and-model-gateway.md)
  once `pnpm chat` runs on Hermes. Until then both exist
- **Date:** 2026-12-28

## Context

[Hermes Agent](https://github.com/NousResearch/hermes-agent) is an open-source (MIT) agent with web
search, a browser, a terminal, memory, skills and schedules. Building those ourselves would take most of
the roadmap. It is made for one user per installation, which fits if every company gets its own.

## Decision

1. **Each company gets its own container and storage.** Hermes's own "profiles" are not a security
   boundary.
2. **Hermes uses its own tools.** We do not limit it to ours.
3. **NiloBot keeps what matters:** app logins, every change in a connected app, approvals, the spending cap,
   the action log and what reaches the owner. Hermes asks NiloBot for these.
4. **Hermes gets no app logins.** It can never change our settings either: they are mounted
   read-only and win over its own.
5. **Exception to the policy gate:** its browser and terminal act without passing the gate. `SOUL.md` tells it
   not to send forms, create accounts or buy anything. That is an instruction, not a barrier.
6. **Made-up data only, for now.** Before it sees a real app, the container with private data loses its
   internet access and a second one does the browsing.
7. **One fixed version.** Hermes changes daily, so we upgrade on purpose.

8. **Hermes thinks through us.** Its model is an address on our worker, which picks the real model, counts
   the cost and stops at the spending cap. The container has a key to that address and to nothing else.
9. **A conversation belongs to one engine.** The company named in `HERMES_COMPANY` uses Hermes. Every
   other company keeps our own loop.

## Owner-facing impact

None. The owner talks to NiloBot and never sees Hermes.

## Consequences

- We gain a lot of ability for little code, and depend on Python code we do not own.
- Every company needs its own container, which costs memory and work to run.
- A run that is cut off does not continue by itself, unlike our own loop. The owner is told, because
  part of the work may already be done.
- Hermes keeps its own copy of each conversation. Forgetting one means deleting it there too.
- To go back, our loop is still there: conversations, facts and app connections stay in our database.
