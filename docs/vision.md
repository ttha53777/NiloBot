# Product Vision

> **NiloBot is a proactive AI employee for businesses.** It learns how a company works,
> watches the tools the company already uses, finds ways to grow revenue and improve
> operations, and does the work, inside limits the owner sets.

## The problem

Small and mid-sized businesses have more opportunities than people to act on them: an
outdated website, competitors nobody is watching, leads that never get a follow-up, support
questions answered by hand at 11pm. AI tools exist for every one of these, but each one
expects the owner to:

- know which tool to pick,
- learn how it works (prompts, workflows, integrations, models),
- keep telling it what to do.

That is a second job. Most owners never get past setup, so the value never arrives.

## What we are building

An AI that behaves like a capable new hire, not like software you configure:

| A traditional AI assistant | NiloBot |
| --- | --- |
| Waits for instructions | Looks for work on its own |
| Forgets between sessions | Keeps a lasting understanding of the business |
| Gives advice | Delivers finished work (pages, campaigns, bots, workflows) |
| The user wires up the tools | Recommends, connects and configures the tools itself |
| Asks about everything | Asks only when it genuinely needs a decision |

### Example work it should find and do

- Connect the dots between apps: an invoice is late because the customer's complaint went
  unanswered, so answer the complaint instead of sending a reminder.
- Research competitors and turn the findings into a marketing strategy.
- Spot revenue opportunities (stale leads, upsell candidates, pricing gaps) and
  operational waste (manual steps, duplicated tools, slow response times).
- Audit the website, if there is one, and fix problems.
- Plan and run marketing campaigns and content calendars.
- Set up SMS bots, customer support agents and automated phone lines.
- Build and maintain automations across Zapier, MCP servers and external APIs.
- Monitor business performance and recommend specific next steps.

## The core loop

```
Observe → Identify opportunities → Prioritize → Plan → Execute → Evaluate → Improve
   ↑                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
```

1. **Observe**: read connected apps, public sources, the market and past results.
2. **Identify opportunities**: turn observations into candidate work tied to a goal.
3. **Prioritize**: rank by expected business impact, confidence, cost and risk.
4. **Plan**: break the chosen work into steps and pick tools for each.
5. **Execute**: do the steps within the approved permissions, budget and autonomy.
6. **Evaluate**: measure the outcome against what was expected.
7. **Improve**: update memory, preferences and future estimates.

The loop runs continuously in the background, on schedules and when events arrive,
whether or not anyone is logged in.

## The owner's experience

Onboarding takes four steps and should finish in minutes:

1. **Connect the apps you already use.** One-click sign-in to email, accounting, documents,
   scheduling, sales, payments or whatever else runs the business. One app is enough to start.
   NiloBot learns the company from it and suggests what else is worth connecting, and why.
2. **Describe your goals in plain words.** "Get more bookings in the slow season," "Stop
   missing calls."
3. **Set your boundaries.** How much it may spend, and how much it may do without asking.
   Sensible defaults are already chosen.
4. **Let it work.** The first useful results show up during or right after onboarding.

Every business runs on different tools, so no single app is required. Many have no website. If there
is one, NiloBot can read it as one more source.

From then on the owner:

- reads a short **feed of work**: done, in progress, and proposed,
- **approves or declines** the few things that need them, from the web, email, SMS or Slack,
- **talks to it** like a colleague when they want something specific.

The owner never has to learn about MCP, APIs, models, agents, prompts or workflows.
See [principles.md](principles.md).

## Who it is for

- **Primary:** owners and operators of businesses with 1 to 200 people who have no
  dedicated engineering or marketing-ops staff.
- **Secondary:** agencies and consultants running NiloBot for several client businesses.
- **Later:** larger companies that need self-hosted deployment and local inference for
  data-control reasons.

## How we measure success

The product works when the time to first value is short, onboarding gets finished, people
rarely have to step in, and the AI finishes most tasks on its own. See [metrics.md](metrics.md).

## What we are not building

- A workflow builder. Workflows exist, but the AI writes and maintains them.
- A chatbot that only answers questions.
- A developer platform. Extensibility is for us and for partners, not a cost the owner pays.
- An unsupervised agent. Autonomy is earned, bounded, auditable and reversible.
