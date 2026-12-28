# Roadmap

NiloBot connects to whatever a company already runs on. It understands the business from that and
helps run it. Every business uses different tools, so NiloBot will need to support a great many, and
none of them is required. A website is one optional source.

Each phase proves one thing before the next one starts, and names the metric it must move
([metrics.md](metrics.md)).

**Staying small and fast.** Build something only if it helps NiloBot understand the business or act
on it, and the current phase needs it.

- The agent loop never knows which app it is using. An app is a set of tools.
- Look details up in the app when needed. Save only what was learned, with where it came from.
- Read what changed in the background, so answers do not start from zero.
- Give the agent only the tools that matter for the request.
- Design shared connector code after the second app, not before the first.

**The idea to prove.** NiloBot is always looking for ways to help. It suggests, the owner gives the
go-ahead, and it does the work, without ever overwhelming them ([vision.md](vision.md)). Screens come
later: the first versions can work through the command line or a plain message.

## Phase 0: Foundations (done)

- Repository, docs, architecture, checks and CI.
- Durable execution, a minimal database and a spending cap.

## Phase 1: A working agent (now)

**Proves:** the agent does useful work with a real model.

- Agent loop with tools, model gateway, conversations and basic memory (done, ADR-0007).
- First live runs with a real model.
- A small set of real tasks for comparing models on quality, cost and speed.
- **Moves:** cost per completed task.

## Phase 2: Safe to connect

**Proves:** a company can trust NiloBot with private data. Nothing real is connected before this.

- Company isolation enforced by the database.
- Safe storage for app logins, out of the model's reach.
- Policy gate, simple approvals and an audit log.
- A decision on which model providers may see private data.
- Applications to vendors that take weeks to approve us, started early
  ([integrations.md](integrations.md)).
- Sign-in and a minimal way to connect an app and approve something. Not a designed product yet.
- **Moves:** onboarding completion.

## Phase 3: Finds ways to help

**Proves:** without being asked, NiloBot brings ideas that owners find worth their time.

- Two apps to start, read-only, chosen by what the first customers rely on. Email and accounting
  (such as QuickBooks) are likely, because together they show what is happening and what it costs.
- A short, current picture of the business: customers, money and work in progress. Every part
  links to its source, and the owner can correct it.
- Facts can be replaced and removed, not only added.
- A review that runs by itself and looks for problems, repetitive work and missed chances, also across
  apps: an invoice is late because the customer's complaint went unanswered.
- Ideas: what it noticed, the evidence, why it matters and what it would do.
- One place that decides whether to speak now, wait for the next summary or stay quiet, and learns
  from what the owner acts on, ignores and declines
  ([the attention budget](principles.md#the-attention-budget)).
- Tested on real inboxes and books, with permission: did it catch what mattered, and stay quiet about
  the rest?
- **Moves:** time to first value, ideas worth the owner's time.

## Phase 4: Acts with approval

**Proves:** owners let it do the work.

- NiloBot prepares the action and the owner approves with one tap. Email replies come first.
- Repetitive work it noticed becomes an automation. It starts with drafts to approve.
- It follows up, measures the result and learns from what was declined.
- With two apps working, design the shared connector: what every app must provide to be added
  quickly. Prove it by adding a third.
- **Moves:** manual interventions per task, realized vs. expected impact.

## Phase 5: Acts on its own

**Proves:** it can be trusted with routine work.

- It offers to stop asking about actions the owner always approves. A switch pauses everything.
- Many more apps, in the order customers need them, through the vendors' own MCP servers
  ([ADR-0011](adr/0011-connect-apps-through-official-mcp-servers.md)). When a task
  needs an app that is not connected, NiloBot asks for it and says why.
- **Moves:** autonomous task completion rate.

## Later, when a customer needs it

- Phone lines, SMS bots and support agents.
- A sandboxed browser for apps without an API.
- Helper agents working in parallel.
- Local models with guided setup, and self-hosting. The model gateway already supports a local model
  for development.
- More website features. What exists is enough for now.
