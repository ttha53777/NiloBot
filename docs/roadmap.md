# Roadmap

Phases are ordered by time to first value. Each phase names the metric it must move
([metrics.md](metrics.md)).

## Phase 0: Foundations (done)

- Repository, docs, architecture and ADRs.
- Workspace scaffolding, checks and CI.
- Durable execution, a minimal database and a spending cap. They moved up from Phase 3 because
  Phase 1 already crawls in the background and pays for model calls.

## Phase 1: "Website in, insights out" (now)

- Onboarding step 1: enter a website.
- Crawl and build the company profile; run a read-only website and SEO audit.
- Work feed shows prioritized findings within minutes.
- Inference gateway with one hosted provider; audit log; basic memory.
- **Moves:** TTFV, onboarding completion.

## Phase 2: Connected and proposing

- First, before any real customer data: database-enforced company isolation, policy gate,
  approvals and full audit log.
- One-click connectors for the first few apps (for example Google Business, website CMS,
  email, CRM).
- Goals in natural language; boundaries page with defaults.
- Opportunities become proposals with grouped approvals.
- **Moves:** onboarding completion, manual interventions per task.

## Phase 3: Acting autonomously

- Schedules and monitoring.
- Trust ramp and kill switch.
- First playbooks executed end to end (SEO fixes, content calendar, lead follow-up).
- **Moves:** autonomous task completion rate.

## Phase 4: Building systems

- SMS bots, support agents, missed-call text-back, phone lines.
- MCP and Zapier adapters with dynamic tool discovery.
- Self-written playbooks from successful plans.

## Phase 5: Local inference and self-hosting

- Node agent: hardware detection, model recommendation, guided install.
- Hybrid routing; self-hosted deployment.
