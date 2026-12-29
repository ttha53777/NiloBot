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
5. **Two containers per company,** because emails and documents can hold instructions from strangers:

   | | Sees private data | Reaches |
   | --- | --- | --- |
   | **Office** | Yes | Only NiloBot: its model and its tools |
   | **Researcher** | No | Its model, and public websites through NiloBot's proxy |

   Neither can reach the database, this computer, its network or the other one. The office can ask the
   researcher one question of at most 300 characters, 20 times a day, and each question is logged.
6. **Exception to the policy gate:** the researcher's browser and terminal act on the internet without passing
   the gate. `SOUL.md` tells it not to send forms, create accounts or buy anything. That is an instruction,
   not a barrier.
7. **One fixed version.** Hermes changes daily, so we upgrade on purpose.
8. **Hermes thinks through us.** Its model is an address on our worker, which picks the real model, counts
   the cost and stops at the spending cap. That is a paid model whose host keeps nothing. Only the made-up
   restaurant uses a free one.
9. **A conversation belongs to one engine.** The company named in `HERMES_COMPANY` uses Hermes. Every
   other company keeps our own loop.
10. **Both use Hermes's skills,** which are written instructions, not extra access: the built-in ones except
    those in `skills.disabled`, and only the optional ones listed in `config/hermes/extra-skills.sh`. Off are
    skills that sign in to other services, buy, call, publish, look into people or get around blocks, and those
    for software, science and hobbies. The researcher cannot save new skills, so no question ends up in one.
11. **On unless there is a reason against it.** We turn off what breaks privacy, skips the owner's yes or spends
    outside the cap, not what merely costs some tokens. So helper agents, the office's own memory and its
    reviews of finished work stay on. A new skill of the office waits as a draft, because a stranger's email
    could have shaped it. Nothing shows or approves drafts yet.
12. **Hermes's schedules and app connections are off.** It saves a schedule without asking, and nobody would see
    the result. Repeating work belongs in `packages/runtime`. The command for it is blocked too, which stops the
    obvious way, not every way. A job made some other way still has no internet and stays under the cap.
13. **The office starts after the worker and never gives up on it.** Hermes looks for NiloBot's tools once, when
    it starts, so its container waits for the worker. It does not check on the worker in between, because after
    a failed check it would drop the tools.
14. **The office's container is its barrier, not Hermes's approval of each command.** Nobody could answer
    those, and they blocked harmless work and cost model calls. The researcher keeps them, because it reads
    websites and has internet.

## Owner-facing impact

None. The owner talks to NiloBot and never sees Hermes.

## Consequences

- We gain a lot of ability for little code, and depend on Python code we do not own.
- Every company needs its own container, which costs memory and work to run.
- A run that is cut off does not continue by itself, unlike our own loop. The owner is told, because
  part of the work may already be done.
- Hermes keeps its own copy of what it saw. So disconnecting any app deletes both containers' data, and
  all conversations and ideas of that company. Saved facts stay.
- A tricked office can still leak a little through its questions to the researcher. The limits narrow that,
  and the log shows it.
- To go back, our loop is still there: conversations, facts and app connections stay in our database.
