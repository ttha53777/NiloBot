# ADR-0008: Connecting apps, starting with Gmail

- **Status:** Accepted. Decisions 1 to 4 are replaced by [ADR-0010](0010-google-apps-through-composio.md)
- **Date:** 2026-12-28

## Context

NiloBot has to read the apps a company uses. We start with one inbox, the founder's own
([plan](../plans/connect-gmail.md)). From February 1, 2027 Google requires AI agents to reach Gmail
through its own MCP server instead of the regular Gmail API. That server can also send and delete.

## Decision

1. **Gmail goes through Google's MCP server**, for noticing new email as well as for reading it.
2. **We only ask for read permission** (`gmail.readonly`). If Google grants more or less than that, we
   give it back and do not connect. Google then refuses everything else, whatever the agent tries.
3. **Saved logins are encrypted** with AES-256-GCM. The key is `ENCRYPTION_KEY`, outside the database.
   Each login is tied to its company, app and account, so a copied row cannot be opened elsewhere.
   Access tokens stay in memory. No login or token is ever shown to a model.
4. **Our own small MCP client.** We only call tools. The official library brings along web servers and
   other packages we do not use. We switch if we need more of the protocol.
5. **`capabilities` may use `db`**, because it owns the connections.
6. **Exception to the isolation rule:** the founder may connect their own account on their own
   computer before company isolation and the policy gate exist. Nobody else's account may be
   connected until they do.

## Owner-facing impact

The owner sees Google's sign-in page once and decides whether NiloBot may read their email. They can
disconnect at any time. Nothing else to configure.

## Consequences

- A leaked database does not open anyone's email. A lost key means connecting again.
- Acting on email later needs a new permission, the policy gate and a new decision.
- Changing the key is not supported yet. Saved logins carry a version so that it can be added.
- Customers need a second Google project and Google's review.
