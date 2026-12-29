# Plan: MVP on Hermes Agent

Status: **In progress**, 2026-12-28. Steps 1 to 3 work on the made-up restaurant, without the parts marked
"Later". Step 4 is built, and waits for the founder to connect real apps.

## Goal

Each company gets its own [Hermes Agent](https://github.com/NousResearch/hermes-agent). Hermes thinks and
works with its own tools. NiloBot is what the owner deals with, and the only thing that can touch
their apps.

The first version serves one company, the founder's own, on one Mac: a daily review brings **at most
one idea**, the owner answers yes, no or "change this", and a yes creates an email **draft**.

**What the owner sees:** one idea at a time, with the reason and the draft. They decide yes, no or
change. They never see Hermes.

**Not included:** sending anything, WhatsApp and SMS, a designed web app, hosting, billing.

## Who does what

| Hermes, one per company | NiloBot |
| --- | --- |
| Reasoning and planning | Conversations with the owner |
| Web search, browser, terminal, files, code | App logins, and reading and changing connected apps |
| Its own memory and skills | Company facts we must not lose, with their source |
| Helper agents | The daily review, schedules, and what reaches the owner |
| | Spending cap, approvals and the action log |

Hermes gets three things from us: a tool server, a model address and a token. The token says which
company it is. A company never comes from the model.

## Build order

### 1. Get Hermes running

- [x] Add a `hermes` service to `docker-compose.yml`: `nousresearch/hermes-agent:v1.1.2`,
      never `latest`, its own volume at `/opt/data`, 3 GB of memory and 2 CPUs. The image is about
      1.5 GB to download.
- [x] Mount only that volume. No home folder, no Docker socket, no `.env` of ours.
- [x] Turn on its API server with a random `API_SERVER_KEY`, reachable from this Mac only.
- [x] Add `config/hermes/config.yaml` and `SOUL.md`. `SOUL.md` takes over the instructions in
      `packages/agent/src/loop/context.ts`: who NiloBot is, plain words, never claim undone work.
- [x] Use a free model and a made-up restaurant. Hermes needs a model with at least 64,000 tokens of
      context, so our local default of 32,000 is too small.

**Done when** it answers a question about the made-up restaurant using web search and its terminal.

### 2. Put NiloBot in front

- [x] **Model address**, in `packages/inference`: accepts Hermes's chat requests, reserves money, sets our
      model and privacy settings whatever Hermes asked for, passes the answer through and records the
      cost. Hermes never gets the OpenRouter key.
- [x] **Hermes client**, in `packages/agent/src/hermes/`: starts a run through `POST /v1/runs` with our run
      ID as `Idempotency-Key`, follows its events and saves the reply.
- [x] Call it from the dispatcher for the company in `HERMES_COMPANY` only. `postMessage` stays
      the only way to give the agent work, so `pnpm chat` does not change. One NiloBot conversation is one Hermes session.
- [x] If Hermes restarts during a run, the run reports `cancelled` or `unknown`. Release it with
      `resolve-unknown`, tell the owner it did not finish, and do not repeat it silently.

**Done when** `pnpm chat` works through Hermes and stops at the spending cap.

### 3. Ideas and approvals

- [x] **Tool server** (MCP over HTTP), in `packages/agent/src/hermes/tool-server.ts`, checked by the company's token.
      First tools: `company_facts`, `remember`, `past_ideas` and `suggest_idea`.
- [x] **`ideas` table:** company, what was noticed, evidence, why it matters, the exact proposed action,
      status, and a key that stops the same idea coming back.
- [ ] Later: **Daily review:** a schedule in `packages/runtime` posts a message. Hermes looks around and calls
      `suggest_idea` or stays silent. NiloBot shows at most one idea a day.
- [x] **Skills:** the office and the researcher both use Hermes's built-in skills and the useful optional ones.
- [ ] Later: **Repeating jobs:** NiloBot offers to repeat a job, and after a yes `packages/runtime` runs it.
- [ ] Later: **Skill drafts:** the owner approves a skill the office wrote, in one plain sentence.
- [ ] Later: **Playbooks:** adapt Hermes's `email-inbox-triage` and `competitor-news-monitor` skills to our tools.
      Keep their MIT notice.
- [x] **`pnpm ideas`:** shows the idea and takes yes or no.
  - Yes: NiloBot itself carries out the saved action, exactly as shown. No model is involved.
  - No: saved, so it does not come back.
  - Later, a change: goes back to Hermes, which returns a new version.
- [x] **Policy gate and action log** ([ADR-0013](../adr/0013-ideas-and-the-first-gate.md)): only an approved idea can start an outside action. Each is logged
      before and after, and runs once.

No Hermes run waits for the owner. An answer can take days, and a waiting run would not survive a restart.

**Done when** the made-up restaurant produces an idea, and a yes shows up in the log exactly once.

### 4. Connect real apps

Hermes now sees private data, and email can contain instructions written by strangers. With open
internet access it could be tricked into sending that data out. So one company gets two containers:

| | Sees private data | Internet | Tools |
| --- | --- | --- | --- |
| **Office** | Yes | None. Reaches only NiloBot | Terminal, files, code, memory, skills, our app tools |
| **Researcher** | No | Open | Web search, browser, terminal, files |

- [x] The office's network has no way out except a small "door" (a relay) to the worker's model and tools. The
      worker still runs directly on the Mac. The researcher has a door of its own, to its model and to a
      proxy that only connects to public websites. Before this, Hermes could reach our database.
- [x] `research` tool: the office asks a question and NiloBot passes it to the researcher. Questions are
      short, limited in number and logged. This narrows the leak but does not close it.
- [x] Offer our existing app readers through the tool server, only for connected apps. The `open_task`
      step goes away.
- [x] Use the paid model whose host keeps nothing for every real company. Only the made-up restaurant keeps
      the free one. Never offer app tools on a model that may keep them.
- [ ] Connect Calendly or Notion first, then Gmail. Only the founder can sign in.
- [x] Add "create Gmail draft" as the first real action. Who connected Gmail before has to connect it again,
      because they agreed to reading only.
- [x] Disconnecting an app also deletes both containers' data and the company's conversations and ideas,
      because app data may be in them. Our saved facts stay.

**Done when** one real idea becomes one real draft, after a yes.

### 5. First customer

- [ ] Script that creates a company's containers, networks, volumes and keys, and one that deletes them.
- [x] Company isolation enforced by the database ([ADR-0014](../adr/0014-company-isolation.md)).
- [ ] Web sign-in, connecting apps, and the idea with its three buttons.
- [ ] Hosting, daily backups, and an alert when a container is down.
- [ ] Google's own servers and review, and vendor terms ([integrations.md](../integrations.md)).
- [ ] Automated checks for the three things that must not break: isolation, approvals and the cap.

## Dates and costs

- **February 1, 2027:** Google access through Composio ends ([ADR-0010](../adr/0010-google-apps-through-composio.md)).
  Before building the Gmail draft, check that Google's own server can create one. If step 4 starts late,
  skip Composio and go straight there.
- **Steps 1 to 3 cost $0** on a free model with made-up data. Free models have limits, so expect waiting.
- **From step 4**, roughly 3 cents per task. That is a guess until we see real token counts. The model
  address records them from step 2.
- **From step 5**, a server per company. Two containers need more than the one we estimated before.

## What happens to the code we have

| Keep | Replace once step 4 works | Leave alone |
| --- | --- | --- |
| Connections, vault, app readers, budget, facts, conversations, runtime | `packages/agent/src/loop/run.ts` and `context.ts` | Website check |

## Rules that change

Recorded in [ADR-0012](../adr/0012-hermes-as-the-agent.md) and `CLAUDE.md`:

- Hermes replaces our agent loop (ADR-0007), and Python code we do not own runs in production.
- **Exception to the policy gate:** Hermes's browser and terminal act without passing it. They hold no app
  logins. `SOUL.md` forbids sending forms, creating accounts and buying, but that is an instruction, not
  a barrier.
- Hermes changes daily. We stay on one version and upgrade on purpose.

## Tests

None are written for now. Try each step by hand against its "done when". Existing tests keep running. The
three checks in step 5 are the exception, because customers depend on them.
