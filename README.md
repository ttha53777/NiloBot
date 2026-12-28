# NiloBot

**A proactive AI employee for businesses.** NiloBot learns how a company works, watches
the tools the company already uses, finds ways to grow revenue and improve operations,
and does the work, inside limits the owner sets.

> It should feel like hiring a capable employee, not configuring enterprise software.

**Status:** Phase 0, foundations. Docs and scaffolding only; nothing is implemented yet.

## How it works

```
Observe → Identify opportunities → Prioritize → Plan → Execute → Evaluate → Improve
```

Onboarding for the owner:

1. Enter your company website.
2. Connect your business apps (one-click sign-in).
3. Describe your goals in plain language.
4. Set spending and autonomy limits (defaults included).
5. Let it work.

## Docs

| Doc | What's in it |
| --- | --- |
| [Vision](docs/vision.md) | What we're building and for whom |
| [Principles](docs/principles.md) | Frictionless-first rules and the complexity budget |
| [Architecture](docs/architecture.md) | System design, layer by layer |
| [Metrics](docs/metrics.md) | TTFV, onboarding completion, interventions, autonomy rate |
| [Roadmap](docs/roadmap.md) | Phases from "website in, insights out" to local inference |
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
  memory/        business context and memory
  agent/         loop stages and playbook engine
  runtime/       durable workflows, schedules, events
  policy/        autonomy, budgets, approvals
  capabilities/  connectors, MCP, Zapier, APIs
  inference/     provider-independent model gateway
  audit/         audit log and event schema
docs/            vision, principles, architecture, ADRs
```

## Development setup

Requirements: Node.js 22+ (`.nvmrc`), pnpm (`corepack enable`), Docker.

```sh
corepack enable
pnpm install
cp .env.example .env          # add a hosted model API key
docker compose up -d          # Postgres + pgvector
pnpm typecheck
```
