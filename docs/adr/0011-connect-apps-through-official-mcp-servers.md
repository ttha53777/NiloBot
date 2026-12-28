# ADR-0011: Connect apps through the vendors' own MCP servers

- **Status:** Accepted
- **Date:** 2026-12-28

## Context

We want 15 integrations at launch ([integrations.md](../integrations.md)) without building 15 API
clients or paying a company in between. Most of these vendors now host an MCP server themselves, and
many let an app register itself.

Vendors differ in what they allow. Some require approval that takes weeks, and some have terms that
limit which AI providers may see the data.

## Decision

- **Order of preference:** the vendor's hosted MCP server, then its official open-source server run by
  us, then its API directly. Within these, prefer automatic registration, then an app we register, then
  an API key the owner pastes.
- **No paid integration platforms**, such as Composio or Zapier. One temporary
  exception: the founder's own Google apps go through Composio until February 1, 2027
  ([ADR-0010](0010-google-apps-through-composio.md)). Customers may only use it if Composio confirms in
  writing that it uses Google's MCP servers and allows our commercial use.
- **Google Workspace uses our own Google app and Google's MCP servers**: first the founder's account,
  then test users, then customers once Google has verified us.
- **We choose the tools.** A vendor can change its tools at any time. For each app we keep a list of
  reviewed tools and set the `effect` of each ourselves. Tools not on the list, and tools whose
  definition changed since the review, are not offered to the model. The vendor's own "read-only"
  labels are a hint, never permission.
- **No open catch-all tools**, such as "call any API method", because nobody can review what they do.
  Stripe, WordPress.com and Wix offer little else, so there our code pins the exact operation. The model
  can only pick from our own list of reads.
- **Text from an app is data, never instructions.** That includes tool descriptions and results.
- **Read-only first**, using the narrowest permission the vendor offers.
- **One flag per app**, off by default and set by us. It goes on only when the sign-in works, the
  terms allow commercial use and any approval is granted. Owners never see an app that is off.
- **Build it with the first app.** Share code when the second one shows what is common.

## First version

Calendly, Notion, Buffer and WordPress.com, for the founder's own accounts on their
own computer, and read-only. The list is in `packages/capabilities/src/vendor/apps.ts`.

- NiloBot registers itself at each sign-in and stores the login encrypted. Vendor addresses are written
  in our code, not looked up.
- Before using a tool, it reads what the vendor's server offers now. A small difference in an input's
  name is adapted to. If a tool is gone, or needs something we do not know, nothing is sent and the
  read is not available. Calendly needs this most: it does not publish its input names.
- Stripe, PayPal and Wix were built and taken out again on 2026-12-28, to stay small.
- The command line stands in for the flag per app. Customers cannot connect anything yet.

This does not relax any rule. Company isolation, safe storage for logins, the policy gate and the
audit log come first.

## Owner-facing impact

A "Connect Calendly" button and the app's own sign-in page. A pasted API key is a last resort. The
owner may have to sign in again when a vendor ends the session, as Stripe does after 14 days.

## Consequences

- Adding an app is mostly review work: terms, permissions and tools.
- We depend on what each vendor's server offers. Where it falls short, we use the API for that part.
- MCP servers answer questions but may not tell us when something changes. Background reviews have to
  ask, within each vendor's limits and terms.
- Intuit's and Google's rules on AI providers constrain the model choice in
  [ADR-0007](0007-agent-loop-and-model-gateway.md).
- Rare apps without an official server or a usable API wait. This replaces the plan to reach them
  through Zapier.
