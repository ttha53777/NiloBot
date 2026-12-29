# ADR-0013: Ideas, a yes or no, and the first policy gate

- **Status:** Accepted. The first part of [ADR-0004](0004-autonomy-and-approval-model.md)
- **Date:** 2026-12-28

## Context

NiloBot should suggest useful work and do it after a yes. Models make mistakes, and text they read can
try to trick them. So what happens after a yes must not depend on a model.

## Decision

1. **An idea is saved text:** what was noticed, where, why it matters and the exact action. It never changes
   after it was saved, so the owner approves what will really happen.
2. **No model is involved after the yes.** NiloBot's own code carries out the saved action.
3. **One gate.** Only `carryOut` in `packages/policy` starts a change outside NiloBot, and only for an idea that
   was waiting for an answer. Tools for models still cannot change anything outside.
4. **At most once.** The start is recorded before the action. If we crash halfway, the owner is asked to
   check, and it is not repeated.
5. **The same topic never comes back,** whatever the owner answered. At most five ideas wait at a time.
6. **The action log holds no content from apps,** only what kind of action and when. The one exception is the text of
   questions to the researcher (ADR-0012), because it leaves the company. It is blanked, and ideas are deleted,
   when an app is disconnected.
7. `audit` may now depend on `db`, because it has to store the log.

There are two kinds of action so far: an email draft, and advice for the owner to act on.

**Since 2026-12-29**, on the experiment branch: "done" needs proof, such as the ID of the draft. If something is missing
first, such as Gmail, the idea stays open. `failed` means that nothing happened for certain, and `unknown` that it
may have. Advice ends with the owner and is never called done. The made-up restaurant's drafts go to an outbox
in our own database.

## Owner-facing impact

One idea at a time, with the reason and the exact email. They decide yes, no or later.

## Consequences

- Adding a new kind of action means writing code for it, on purpose.
- Changing an idea is not possible yet. The owner says no, or edits the draft.
- Autonomy levels, grouped approvals and expiry from ADR-0004 are still missing.
