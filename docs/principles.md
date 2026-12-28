# Product and Engineering Principles

These principles decide trade-offs. When two options are close, pick the one that exposes
less complexity to the business owner.

## 1. Frictionless first

Our users are business owners, not engineers. **The product should feel like hiring a
capable employee, not configuring enterprise software.**

- The owner never needs to understand MCP, APIs, model selection, agent orchestration,
  prompt engineering or workflow configuration.
- Every screen, question and setting has to justify the attention it costs.
- Pick good defaults instead of offering choices. Make advanced controls available, but
  keep them out of the way.

### The complexity budget

Every design doc and ADR answers one question: **"What does the owner see, and what are
they asked to decide?"** If the answer is more than "nothing new," the doc must justify
it and say how we will remove or shrink it later.

| Internal concept | What the owner sees |
| --- | --- |
| Connector, OAuth scopes, MCP server | "Connect Shopify" button |
| Model provider, routing, local vs. cloud | "Run on our cloud" or "Run on my own computer" |
| Playbook, workflow, Zap | "Set up missed-call text-back"; then it is simply done |
| Autonomy policy, risk tier | "Ask me before: spending money · messaging customers · publishing" |
| Budget ledger | "Monthly limit: $200" |
| Agent run, retry, failure | Nothing, unless it needs a decision. Then: one clear question |

## 2. Take initiative, ask rarely

- The AI looks for work all the time. Never finding anything is a product bug, but so is filling the
  silence. Better no idea than a weak one.
- Ask a question only when the answer changes what happens and the AI cannot work it out
  from memory, connected data or a safe default.
- Never ask the same question twice. Answers become remembered preferences.
- Group approvals together ("3 posts ready for this week: approve all?").
- Make each approval request stand on its own: what, why, expected impact, cost, how to undo.

### The attention budget

The owner's attention is the scarcest thing we spend. Everything NiloBot wants to say goes one of
three ways:

| | When | Example |
| --- | --- | --- |
| **Now** | Waiting would cost the business something, and only the owner can act | A customer will cancel today unless someone replies |
| **In the next summary** | Useful, but it can wait | Eight regular customers have not ordered in 90 days |
| **Nowhere** | Routine, uncertain, already handled or already declined | A newsletter arrived |

- When in doubt, choose the quieter way. NiloBot can still act on it, or answer when asked.
- One matter is one message, however many emails or apps it involves.
- Being ignored is an answer: bring up less of that kind.
- No feature may contact the owner by itself. All of it goes through this one decision.

## 3. Trust is earned and bounded

- Autonomy grows with track record: when the owner keeps approving one kind of action,
  the AI offers to stop asking about it.
- Hard limits (budget, permissions, actions that cannot be undone) are never crossed
  without explicit approval, however confident the AI is.
- Every action is logged, can be explained, and is reversible where possible.
- One switch pauses everything.

## 4. Fix things without being asked

- Retry, route around and repair failures quietly. Escalate only when the owner can
  actually help (for example, an expired login only they can renew).
- When escalating, describe the problem in business terms and give a one-tap fix.

## 5. Results, not activity

- Report outcomes ("12 new bookings from the SMS follow-up") rather than effort
  ("ran 47 agent steps").
- Every task has an expected impact and is measured against it afterwards.

## 6. Provider-independent and local-first by design

- No component depends directly on a single model vendor. Inference goes through one
  gateway that can route to hosted APIs or to the customer's own hardware.
- Local inference must be as easy as cloud: the system detects hardware, recommends a
  model and installs it with guidance. Cloud is the zero-setup default.
- Business data stays where the customer decides it stays.

## 7. Engineering defaults

- **Durable by default:** background work survives restarts, deploys and provider outages.
- **Auditable by default:** no side effect without an audit record.
- **Policy by default:** no tool call without passing the policy gate.
- **Boring infrastructure:** Postgres first; add systems only when a metric demands it.
- **Self-hostable:** the whole stack runs with one command on one machine.
