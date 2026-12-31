# ADR-0004: Autonomy, budgets and approvals

- **Status:** Proposed. Partly built in [ADR-0013](0013-ideas-and-the-first-gate.md) and
  [ADR-0018](0018-pause-reads-and-expiry.md)
- **Date:** 2026-12-27

## Context

The AI must take initiative without losing the owner's trust. Too many approval requests
ruin the experience; too few create risk.

## Decision

- One **policy gate** checks every external side effect: permission, autonomy, budget, risk.
- Autonomy levels per action category: `observe-only`, `propose`, `act-with-approval`,
  `act-and-notify`, `act-silently`.
- Each capability declares a **risk tier** and whether it can be undone. Irreversible,
  legal and financial actions always need approval.
- Budgets use a reserve-then-commit ledger covering inference and third-party spend.
- Approvals are grouped, explained in business terms, expire, and have a safe default.
- **Trust ramp:** repeated approvals of a category lead to an *offer* to raise autonomy.
  Autonomy is never raised silently.
- Every decision of the gate is written to the audit log.

## Owner-facing impact

One "Boundaries" page: a monthly spending limit and plain-language toggles such as "Ask me
before messaging customers." Defaults suit most businesses.

## Consequences

- Every capability needs risk metadata before it can be used.
- The prioritizer must take approval cost (owner attention) into account.
