# Product Vision

> **NiloBot is a proactive AI employee for businesses.** It is always looking for ways to improve
> the business, simplify its work and win more customers. It brings the ideas, the owner gives the
> go-ahead, and it does the work.

The owner should not have to know what to ask for. NiloBot does the noticing, the thinking and the
work, and takes as much as possible off the owner's hands. They can talk to it whenever they like,
but it has to be useful even if they never do.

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
| Notifies you about everything | Speaks up only when it matters |

### Example work it should find and do

- Connect the dots between apps: an invoice is late because the customer's complaint went
  unanswered, so answer the complaint instead of sending a reminder.
- Notice what slipped through: an important email from yesterday that nobody opened.
- Spot repetitive work, such as copying orders into a spreadsheet every Friday, and take it over.
- Follow up on leads the business already has but is losing, such as unanswered quote requests.
- Research competitors and turn the findings into a marketing strategy.
- Spot revenue opportunities (stale leads, upsell candidates, pricing gaps) and
  operational waste (manual steps, duplicated tools, slow response times).
- Audit the website, if there is one, and fix problems.
- Plan and run marketing campaigns and content calendars.
- Set up SMS bots, customer support agents and automated phone lines.
- Build and maintain automations across Zapier, MCP servers and external APIs.
- Monitor business performance and recommend specific next steps.

## The core loop

For the owner, it is simple: NiloBot **looks**, **suggests**, gets the **go-ahead**, **does it** and
**learns** from the result. Inside, that takes these steps:

```
Observe → Identify opportunities → Prioritize → Plan → Execute → Evaluate → Improve
   ↑                                                                          │
   └──────────────────────────────────────────────────────────────────────────┘
```

1. **Observe**: read connected apps, public sources, the market and past results.
2. **Identify opportunities**: turn observations into candidate work: problems, repetitive
   tasks to take over, and missed chances. The owner does not need to have set a goal.
3. **Prioritize**: rank by expected business impact, confidence, cost and risk, and decide whether
   it is worth the owner's attention at all.
4. **Plan**: break the chosen work into steps and pick tools for each.
5. **Execute**: do the steps within the approved permissions, budget and autonomy.
6. **Evaluate**: measure the outcome against what was expected.
7. **Improve**: update memory, preferences and future estimates.

The loop runs continuously in the background, on schedules and when events arrive,
whether or not anyone is logged in.

## The owner's experience

The owner has one thing to do, and it takes minutes:

1. **Connect the apps you already use.** One-click sign-in to email, accounting, documents,
   scheduling, sales, payments or whatever else runs the business. One app is enough to start.
   NiloBot learns the company from it and suggests what else is worth connecting, and why.
2. **NiloBot takes it from there.** It starts looking right away, and the first useful idea shows up
   during or right after setup.

Everything else is optional and can wait. Goals ("get more bookings in the slow season") come up in
conversation. Limits start out safe: a low spending limit, and it asks before doing anything outside
NiloBot.

Every business runs on different tools, so no single app is required. Many have no website. If there
is one, NiloBot can read it as one more source.

From then on the owner:

- gets a few good **ideas**, each with what NiloBot noticed, why it matters and what it would do,
- says **yes, no or "change this"**, from the web, email, SMS or Slack,
- sees what is **done and in progress** whenever they want to look,
- **talks to it** like a colleague when they want something specific.

As the owner keeps saying yes to the same kind of work, NiloBot offers to handle it without asking.
That is how it becomes hands-off, without asking for blind trust on the first day.

### Never overwhelming

NiloBot looks constantly but speaks rarely. A good employee does not report every email that comes
in. They mention the one that matters: "Dana asked yesterday whether you can start Monday, and
nobody has replied." If NiloBot starts to feel like a notification app, it has failed.

- It judges what matters to this business: who it is from, what is at stake, whether it can wait and
  whether someone is already on it.
- What can wait goes into one short summary. Only what cannot wait interrupts.
- It mentions something once, and drops it when the owner has dealt with it or waved it away.
- It learns from what the owner acts on, ignores and declines.
- When nothing is worth saying, it says nothing.

The owner never has to learn about MCP, APIs, models, agents, prompts or workflows.
See [principles.md](principles.md).

## Who it is for

- **Primary:** owners and operators of businesses with 1 to 200 people who have no
  dedicated engineering or marketing-ops staff.
- **Secondary:** agencies and consultants running NiloBot for several client businesses.
- **Later:** larger companies that need self-hosted deployment and local inference for
  data-control reasons.

## How we measure success

The product works when the time to first value is short, setup gets finished, most of what
it brings up is worth it to the owner, people rarely have to step in, and the AI finishes most tasks
on its own. See [metrics.md](metrics.md).

## What we are not building

- A workflow builder. Workflows exist, but the AI writes and maintains them.
- A chatbot that only answers questions.
- A notification app. Reminders are useful only when they are few and right.
- A developer platform. Extensibility is for us and for partners, not a cost the owner pays.
- An unsupervised agent. Autonomy is earned, bounded, auditable and reversible.
