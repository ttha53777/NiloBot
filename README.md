# NiloBot

**A proactive AI employee for businesses.** NiloBot learns how a company works, watches
the tools the company already uses, finds ways to grow revenue and improve operations,
and does the work, inside limits the owner sets.

> It should feel like hiring a capable employee, not configuring enterprise software.

**Status:** Phase 1 has started. You can talk to NiloBot from the command line. It uses tools,
remembers what it learns and answers. It can read a website and, for the founder's own accounts, connected apps such as Gmail, Calendly and Notion (`pnpm connect gmail "Company name"`). Next come the safety basics.

## How it works

```
Observe → Identify opportunities → Prioritize → Plan → Execute → Evaluate → Improve
```

For the owner:

1. Connect an app you already use (one-click sign-in).
2. NiloBot looks for ways to help and brings a few good ideas. It stays quiet about the rest.
3. Say yes, and it does the work.

Goals, limits and conversation are there when you want them, with safe defaults until then.

## Docs

| Doc | What's in it |
| --- | --- |
| [Vision](docs/vision.md) | What we're building and for whom |
| [Principles](docs/principles.md) | Frictionless-first rules and the complexity budget |
| [Architecture](docs/architecture.md) | System design, layer by layer |
| [Metrics](docs/metrics.md) | TTFV, onboarding completion, interventions, autonomy rate |
| [Roadmap](docs/roadmap.md) | Phases from a working agent to one that understands and helps run the business |
| [ADRs](docs/adr/) | Architecture decisions |

## Repository layout

```
apps/
  web/           owner-facing web app
  api/           public API, auth, webhooks
  worker/        intelligence loop + background execution
  node-agent/    local hardware detection and model install
packages/
  core/          shared domain types
  db/            database schema, migrations and connection
  memory/        business context and memory
  agent/         loop stages and playbook engine
  runtime/       durable workflows, schedules, events
  policy/        autonomy, budgets, approvals
  capabilities/  app connections, MCP client, APIs
  inference/     provider-independent model gateway
  audit/         audit log and event schema
docs/            vision, principles, architecture, ADRs
```

## Development setup

Requirements: Node.js 22.13+, 24 or 26+ (CI uses the version in `.nvmrc`), pnpm 10, Docker.

```sh
npm install -g pnpm@10
pnpm install
cp .env.example .env          # add an OpenRouter API key, or a local model
docker compose up -d --wait   # Postgres + pgvector
pnpm check                    # formatting, types, lint and tests, as in CI
```

Talk to NiloBot about a business. The worker does the work, so keep it running:

```sh
pnpm worker                   # in one terminal
pnpm chat "Ada's Shop"        # in another; a website address works too
```

Check a website in about 2 seconds and save the results (no AI yet):

```sh
pnpm check-website example.com
```

Try it on a made-up restaurant. Set `HERMES_FILES=./.data/demo` in `.env` and leave `HERMES_COMPANY` empty.
Once a day NiloBot looks for something that matters, also when nobody asks. The review runs at 13:00 UTC, or
when the worker starts after that:

```sh
pnpm worker                   # in one terminal
pnpm page "Olive & Ember"     # what it suggests, what it keeps doing and what was done
```

The page opens at http://127.0.0.1:4310, for this computer only. It also has the button that pauses NiloBot. `pnpm ideas` and `pnpm repeating` do the same in
the terminal.

Once you said yes to a reply for someone who wrote, NiloBot offers to keep doing that. It then looks every 15
minutes for people who waited a day without an answer ([ADR-0016](docs/adr/0016-repeating-work.md)).

To use Hermes for it instead ([plan](docs/plans/hermes-mvp.md)), set the other `HERMES_` values too, with
`HERMES_COMPANY="Olive & Ember"`. The image takes several GB of disk:

```sh
docker compose --profile hermes up -d
pnpm worker                   # in one terminal; Hermes's office waits for it
pnpm chat "Olive & Ember"     # in another; other companies use our own agent
pnpm ideas "Olive & Ember"    # what it suggests; answer yes or no
```

After a change in `config/hermes` or in NiloBot's tools, restart both, because Hermes only looks when it
starts:
`docker compose --profile hermes up -d --force-recreate office researcher`.

`pnpm worker` applies database migrations and runs the background worker. Run only one at a
time ([ADR-0005](docs/adr/0005-dbos-for-durable-execution.md)). Tests need Postgres running and
create their own temporary databases.

If your `.env` is older than ADR-0014, copy the two database lines from `.env.example` into it. The
worker refuses to start until you do.

`pnpm format` fixes formatting. Tests live next to the code as `src/**/*.test.ts`.

To use one package from another, add `"@nilobot/<name>": "workspace:*"` to its
`package.json` and a matching entry to `references` in its `tsconfig.json`. Which packages
may depend on which is set in `tooling/boundaries.mjs`, and the tests enforce it.
