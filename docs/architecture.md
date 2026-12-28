# Architecture

Status: **Draft v0.1**. This describes the target system. Little of it is built yet.
Decisions with lasting impact are recorded in [`docs/adr/`](adr/).

Each section ends with **Owner-facing surface**: what, if anything, this part of the
system exposes to the business owner. The rule is in [principles.md](principles.md#the-complexity-budget).

---

## Overview

```
                    ┌──────────────────────────────────────────────┐
  Owner  ─────────► │ 1. Experience layer                          │
  (web, email,      │    onboarding · work feed · approvals · chat │
   SMS, Slack)      └───────────────┬──────────────────────────────┘
                                    │
┌───────────────────────────────────▼──────────────────────────────────────┐
│ 3. Intelligence loop (agent runtime)                                     │
│   Observe → Identify → Prioritize → Plan → Execute → Evaluate → Improve  │
└──────┬──────────────────┬───────────────────┬──────────────────┬─────────┘
       │                  │                   │                  │
┌──────▼───────┐  ┌───────▼────────┐  ┌───────▼────────┐  ┌──────▼─────────┐
│ 2. Business  │  │ 4. Execution   │  │ 5. Policy &    │  │ 7. Inference   │
│    context & │  │    runtime     │  │    governance  │  │    gateway     │
│    memory    │  │ (durable jobs, │  │ (autonomy,     │  │ (cloud + local │
│              │  │  schedules,    │  │  budgets,      │  │  models,       │
│              │  │  events)       │  │  approvals)    │  │  routing)      │
└──────────────┘  └───────┬────────┘  └───────┬────────┘  └────────────────┘
                          │                   │
                  ┌───────▼───────────────────▼───────┐
                  │ 6. Capability & tool layer         │
                  │  connectors · MCP · Zapier · APIs  │
                  └───────────────────────────────────┘

         8. Audit & observability: every layer writes to it
```

---

## 1. Experience layer

Built around three surfaces, not a dashboard of settings:

- **Onboarding**: connect an app → working. Whichever app it is, the AI learns the company from
  it and starts looking for ways to help. Goals are optional and come up in conversation. Boundaries
  start with safe defaults.
- **Work feed**: a short, ranked list of *Done*, *In progress* and *Proposed* items, each
  with its business result.
- **Conversation**: natural-language requests and questions, with the full business context.

Approvals and questions go out over the owner's preferred channel (web push, email, SMS,
Slack) and can be answered with one tap. What goes out, and when, is one decision made in one place:
[the attention budget](principles.md#the-attention-budget).

**Owner-facing surface:** this is the product. Keep it small.

## 2. Business context & memory

Lasting understanding of each company, built automatically and refined over time.

| Store | Contents | Built from |
| --- | --- | --- |
| **Company profile** | Industry, offering, audience, locations, brand voice, competitors | Connected apps, conversations, public data |
| **Goals & priorities** | Owner goals turned into measurable objectives | Onboarding conversation; updated from chat |
| **Preferences** | Approval habits, tone, things to avoid, answered questions | Every interaction (never ask twice) |
| **Knowledge** | Documents, FAQs, product catalog, policies | Connected apps, uploads, website |
| **Episodic memory** | What was tried, what happened, what was learned | Task outcomes (Evaluate step) |
| **Entity graph** | Customers, leads, products, campaigns, and how they relate | Connected app sync |

Implementation sketch: Postgres for structured data, `pgvector` for retrieval, with each
company's data scoped by tenant through row-level security. Memory is read through a
**context assembler** that builds a compact, relevant context for each agent step instead
of loading everything.

**Owner-facing surface:** a readable "What I know about your business" page the owner can
correct. No schemas.

## 3. Intelligence loop

**Built so far:** one agent that uses tools in a loop until a request is done
([ADR-0007](adr/0007-agent-loop-and-model-gateway.md)). The stages below describe the target, and
each gets its own module only when the single loop turns out to be too weak.

Long-running agents built from specialized stages. Each stage is a replaceable module with
typed inputs and outputs, so stages can be tested and evaluated separately.

| Stage | Responsibility | Triggers |
| --- | --- | --- |
| **Observe** | Pull signals from connectors, website, market sources; detect changes and anomalies | Schedules, webhooks, connector sync |
| **Identify** | Turn signals plus goals into candidate **opportunities**, each with a hypothesis and expected impact | New observations |
| **Prioritize** | Score: `impact × confidence × goal alignment ÷ (cost + risk + effort)`; dedupe; respect budget | New or updated opportunities |
| **Plan** | Choose a **playbook** (or compose a new one); break it into steps; resolve the needed capabilities | Opportunity selected |
| **Execute** | Run steps through the execution runtime; every side effect passes the policy gate | Plan approved (automatically or by the owner) |
| **Evaluate** | Measure the outcome against expected impact; detect regressions | Step and task completion, delayed checks |
| **Improve** | Update memory, preferences, playbook quality scores and prioritizer calibration | Evaluation results |

**Playbooks** are reusable, versioned plans for common jobs ("website SEO audit",
"missed-call text-back", "competitor watch", "lead follow-up sequence"). They are written
and maintained by us and by the AI, never by the owner. When no playbook fits, the
planner composes one from capabilities and, if it works, saves it as a candidate playbook.

**Owner-facing surface:** opportunities and results in the work feed, in business terms.

## 4. Execution runtime

Background work that is durable, resumable and observable.

- **Durable workflows**: every task is a workflow whose state is checkpointed, so it
  survives restarts, deploys and provider outages. Long waits (an approval, "check results
  in 7 days") are free.
- **Schedules**: recurring monitoring (daily site checks, weekly competitor scans).
- **Event ingestion**: webhooks and connector change feeds become observations.
- **Recovery**: automatic retries with backoff, fallback providers and tools, and a
  repair step that tries alternative plans before escalating to the owner.
- **Isolation**: generated code and browser automation run in sandboxes.

Start with a Postgres-backed job queue and keep the workflow interface narrow, so it can
move to a dedicated durable-execution engine later. See [ADR-0003](adr/0003-durable-execution.md).

**Owner-facing surface:** none. Failures show up only when the owner's action is needed.

## 5. Policy & governance

Every action that changes something outside the system goes through one **policy gate**.

- **Autonomy levels** per action category:
  `observe-only` → `propose` → `act-with-approval` → `act-and-notify` → `act-silently`.
- **Risk tiers** set the default autonomy for an action: reading data is low risk;
  publishing content, messaging customers, spending money and deleting data are higher;
  irreversible or legal and financial commitments always need approval.
- **Budgets**: monthly and per-task limits for both inference and third-party spend,
  enforced before the action runs (a reserve-then-commit ledger).
- **Permissions**: connector scopes plus per-capability allow and deny lists.
- **Approvals**: grouped, explained, with expiry and a safe default for when nobody answers.
- **Trust ramp**: after repeated approvals of the same kind of action, the AI offers to
  raise its autonomy for that category. It never raises autonomy silently.
- **Kill switch**: pause one task, one playbook, or the whole company.

See [ADR-0004](adr/0004-autonomy-and-approval-model.md).

**Owner-facing surface:** a single "Boundaries" page with plain-language toggles and a
spending limit. Good defaults; most owners change nothing.

## 6. Capability & tool layer

The planner works with **capabilities** ("send SMS", "update web page", "create calendar
event", "read orders"), not with specific vendors. A capability registry maps each one to
whichever **provider** the company has connected:

- **Native connectors**: OAuth-based integrations to common SaaS tools.
- **MCP servers**: discovered and attached dynamically; their tools are mapped to capabilities.
- **Zapier and similar platforms**: to reach the long tail of apps.
- **Direct APIs**: for anything else, called through generated and sandboxed clients.
- **Built-in services**: web crawling and auditing, browser automation, telephony and SMS,
  content generation.

**Dynamic tool discovery**: when a plan needs a capability nobody has connected, the
system finds candidate providers, ranks them, and asks the owner to connect *one* app,
with a reason ("Connect Twilio so I can text back missed calls").

Credentials are stored encrypted, scoped per tenant, and never enter model context.

**Owner-facing surface:** "Connect X" buttons, suggested at the moment they matter.

## 7. Inference gateway

All model calls go through one gateway. Nothing else imports a vendor SDK.

- **Task classes, not model names**: callers ask for `reasoning`, `fast`, `vision`,
  `embedding` or `speech`; routing maps each class to a concrete model.
- **Providers**: hosted APIs (Anthropic, OpenAI and others) and local runtimes (Ollama,
  vLLM, llama.cpp), all behind one interface.
- **Routing policy**: picks by capability, data-residency rules, cost, latency and health;
  falls back automatically when a provider fails.
- **Metering**: every call is charged against the company budget and logged.
- **Local setup**: a lightweight node agent detects the hardware (GPU, VRAM, RAM),
  recommends models that fit, installs them with guidance, and registers itself with the
  gateway. Hybrid mode sends work to the cloud only when local models are not good enough,
  and only if the policy allows it.

Initial development uses hosted models only. The interface is designed so local providers
can be added without changing callers. See [ADR-0002](adr/0002-provider-independent-inference.md).

**Owner-facing surface:** one choice, "Our cloud" (default) or "My own hardware",
followed by a guided installer.

## 8. Audit & observability

- **Audit log**: append-only and tamper-evident. Each record holds who or what acted,
  what was done, why (the opportunity, plan step and model rationale), the policy decision,
  cost, inputs and outputs (redacted), and how to undo it.
- **Metrics**: product metrics ([metrics.md](metrics.md)) are computed from audit events.
- **Tracing**: every agent run is traced across stages, model calls and tool calls, so
  any outcome can be replayed and debugged.
- **Evals**: offline suites for each stage and playbook; quality checks before rollout.

**Owner-facing surface:** an "Activity" view in plain language ("Updated the title on
your Services page to improve search ranking. Undo").

---

## Deployment modes

| Mode | Control plane | Inference | For |
| --- | --- | --- | --- |
| **Hosted** (default) | Our cloud | Hosted providers | Most customers |
| **Hybrid** | Our cloud | Customer hardware, with cloud fallback | Cost- or privacy-sensitive customers |
| **Self-hosted** | Customer infrastructure (single `docker compose` or Helm) | Customer choice | Regulated or large customers |

## Repository map

| Path | Section | Purpose |
| --- | --- | --- |
| `apps/web` | 1 | Owner-facing web app |
| `apps/api` | 1, 5 | Public API, auth, webhooks |
| `apps/worker` | 3, 4 | Agent loop and background execution |
| `apps/node-agent` | 7 | Local hardware detection and model install |
| `packages/core` | all | Shared domain types and IDs |
| `packages/db` | all | Database schema, migrations and connection |
| `packages/memory` | 2 | Business context stores and context assembler |
| `packages/agent` | 3 | Loop stages and playbook engine |
| `packages/runtime` | 4 | Workflow, schedule and event abstractions |
| `packages/policy` | 5 | Policy gate, autonomy, budgets, approvals |
| `packages/capabilities` | 6 | Capability registry, connectors, MCP and Zapier adapters |
| `packages/inference` | 7 | Inference gateway and provider adapters |
| `packages/audit` | 8 | Audit log and event schema |

## Open questions

- Managed OAuth provider vs. building our own connector auth.
- Sandboxing technology for generated code and browser automation.
- Pricing model and how it relates to customer-visible budgets.
- How much of the trust ramp is per action category versus per playbook.
