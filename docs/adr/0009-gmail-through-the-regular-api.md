# ADR-0009: Gmail through the regular API, with code from OpenConnector

- **Status:** Replaced by [ADR-0010](0010-google-apps-through-composio.md). It replaced decision 1 of [ADR-0008](0008-connecting-apps-and-gmail.md)
- **Date:** 2026-12-28

## Context

Our Gmail connector used Google's MCP server and could only search.
[OpenConnector](https://github.com/oomol-lab/open-connector) has a much more complete one, built on the
regular Gmail API. Google's rule that outside AI agents must use its MCP server
([AI terms](https://workspace.google.com/terms/ai-tools)) takes effect on February 1, 2027, so it does
not apply yet.

## Decision

1. **Gmail goes through the regular Gmail API.**
2. **We adapt the reading parts of OpenConnector v1.9.4**: search, whole conversations, email parsing
   and waiting when Gmail is busy. That version has the plain Apache 2.0 license; later ones add
   conditions. The license is in `packages/capabilities/licenses`.
3. **We do not run OpenConnector as a service.** Sign-in and saved logins stay ours, as ADR-0008 decided.
4. **Still read-only.** The permission and the check on it do not change, and the code only sends GET.

## Owner-facing impact

None. The same sign-in and the same permission. Nobody has to connect again.

## Consequences

- NiloBot can read whole emails and see which attachments they have.
- We maintain this copy ourselves.
- **Decide again before February 1, 2027.** After that Google may restrict or remove access for agents
  that use the regular API. The rest of NiloBot only sees the `Gmail` interface, and `callMcpTool` stays,
  so moving back changes one file. The earlier version is in commit `acae2eb`.
- The Google project needs the regular Gmail API turned on.
