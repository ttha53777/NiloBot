# ADR-0010: Google apps through Composio

- **Status:** Accepted. Replaces decisions 1 to 4 of [ADR-0008](0008-connecting-apps-and-gmail.md)
  and [ADR-0009](0009-gmail-through-the-regular-api.md)
- **Replaced for Workspace apps,** such as Gmail and Calendar, by [ADR-0017](0017-google-through-its-own-servers.md),
  proposed on the experiment branch
- **Date:** 2026-12-28

## Context

The first customers are restaurants, which run on many Google apps. Connecting each one ourselves
means our own Google sign-in, its review and a yearly security assessment. Composio holds sign-ins
for many apps and has its own Google app.

## Decision

1. **Composio is how we connect Google apps**, using its own Google sign-in where it has one. Where
   it does not cover an app, we add our own auth config for that app only.
2. **We call its REST API ourselves.** Its SDK brings model vendor packages (ADR-0002).
3. **The company is Composio's user.** Our database says which account each company connected, and
   the account ID is encrypted and tied to the company. Neither ever comes from a model.
4. **A link is only accepted from the person it was made for.** A web app must confirm it with
   Composio's callback identity verification, or someone could send their link to another owner
   and receive that owner's account. Until there is a web app, only the founder connects, on their
   own computer.
5. **NiloBot narrows what Google does not.** Each app has a short list of actions that change
   nothing. Tool versions are pinned.
6. **The agent sees an app's tools only for the task at hand**, and only for connected apps.
7. **A model whose host may keep prompts gets no app tools.**

8. **Two apps are built but switched off.** Business Profile probably needs our own Google app and
   Google's approval. Maps asks for the owner's whole Google Cloud account, only to look up places.
9. **This is temporary, and ends before February 1, 2027.** From then on Google requires outside AI
   agents to use its own MCP servers ([details](../integrations.md#google-workspace)). By that date
   we move to them, or stop reading Google apps.

Since [ADR-0013](0013-ideas-and-the-first-gate.md), NiloBot can also write a Gmail draft after the owner's yes. Models
still only get tools that read. Sending is not possible.

## What this gives up

- **Google no longer enforces read-only.** Composio's Google app asks for full access, for example to
  send and delete email, and for Maps to manage the owner's whole Google Cloud account. Our code is
  what stops it. A stolen Composio API key could use all of it.
- **Composio sees the data** and keeps requests and responses for up to a year, unless Zero Data
  Retention (a paid feature) is on.
- Google's consent screen names Composio, not NiloBot.

## Owner-facing impact

For each app the owner reads what NiloBot will do and what Google will really allow, says yes, and
signs in with Google. They can disconnect at any time, which also deletes the conversations that
used the app. Nothing to configure.

## Still required before anyone else connects

Database-enforced company isolation, the policy gate and audit log, a signed-in web page that
confirms links, and legal review of sending customer data to Composio.
