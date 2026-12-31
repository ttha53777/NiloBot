# ADR-0017: Google Workspace through Google's own servers

- **Status:** Proposed. In use on the branch `experiment/unified-agent-runtime`. Carries out decision 9 of
  [ADR-0010](0010-google-apps-through-composio.md)
- **Date:** 2026-12-31

## Context

From February 1, 2027, Google requires AI agents to reach Workspace data through its own MCP servers. Composio does
not show that it does. Google's servers are generally available now, and offer everything we used.

## Decision

1. **Gmail, Calendar, Drive, Docs, Sheets, Slides and Tasks use Google's servers,** through the same code as our
   other vendors ([ADR-0011](0011-connect-apps-through-official-mcp-servers.md)). Nothing else holds the login or
   sees the data.
2. **Our own app at Google.** Google does not let NiloBot register itself. The app's ID and secret are in `.env`.
3. **Only the permissions we use.** Every app but Gmail can only read, and Google enforces that. A sign-in that gives
   less or more is refused.
4. **Gmail drafts need a permission that also allows sending.** Google lists a narrower one, but not in its setup
   guide, so we have not relied on it. What prevents sending is our code: the only write is `create_draft`, and only
   the gate can call it.
5. **Composio stays for Ads, Analytics and Search Console.** They are not Workspace apps.
6. **Google cancels all of an owner's apps at once.** So the permission is cancelled with the last one. Until then
   we delete only our own login.

## Owner-facing impact

They sign in with Google per app, on a page that names NiloBot instead of Composio. Who connected through Composio
has to connect again. A yes to a draft while signed out says so, and the idea stays open.

## Consequences

- Each of us needs a Google app of our own to try it, about ten minutes of work once.
- A personal Google app works for one account. Pilots need one in testing, and customers one that Google verified.
- Reading a spreadsheet takes one range at a time.
- `google/gmail.ts` calls the Gmail API directly and nothing uses it. It can be deleted.
