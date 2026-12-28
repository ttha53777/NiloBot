# Plan: connect Gmail

Status: **In progress**, 2026-12-28. Step 1 works with a real account. Still to check: that it
still works two hours later.

**Since then:** Google apps connect through Composio ([ADR-0010](../adr/0010-google-apps-through-composio.md)).
That replaces step 1 and the rules about read permission below.

## Goal

Connect one inbox, the founder's own, read-only. NiloBot notices new email by itself and brings up
only what matters. This tests the core idea of the product: **can it tell what is important, and stay
quiet about the rest?**

**What the owner sees:** Google's sign-in page once, then a few good ideas. Nothing to configure.

**Not included:** sending, drafting or labelling, other people's inboxes, other apps, screens, and a
paid connection service.

## What Google's rules decide for us

Checked on 2026-12-28. Sources are at the end.

1. **An AI agent must reach Gmail through Google's MCP server.** This is enforced from
   **February 1, 2027**. It also covers software that regularly collects email for an AI to read. So we
   use MCP for noticing new email too, and not the regular Gmail API. That leaves one way in, and less
   to build.
   **Changed the same day:** we use the regular Gmail API for now, because the rule is not in force yet
   ([ADR-0009](../adr/0009-gmail-through-the-regular-api.md)).
2. **The MCP server can also send, reply, forward and trash.** We ask Google for read permission only
   (`gmail.readonly`), so Google itself refuses everything else, whatever the agent tries.
3. **A "Personal" Google project** lets the founder connect their own account without a review and
   without signing in again every week. It can never be opened to other people. Customers need a
   second project and Google's review.
4. **5,000 MCP requests a day are free**, shared by everyone on the project. Checking one inbox every
   15 minutes uses about 100.
5. **Email content must be protected against hidden instructions**, and everything obtained from Gmail
   must be deleted when the owner disconnects.

## How it works

```
Every 15 minutes ── anything new? ── no ──► stop. No AI, no cost.
                          │ yes
                          ▼
              agent reads what looks relevant
                          │
          ┌───────────────┼────────────────┐
          ▼               ▼                ▼
        now         next summary        nowhere
```

- **Noticing** is plain code. It searches the inbox for the last day, leaves out promotions and
  social, and compares message IDs with those already seen.
- **Judging** is the agent. It gets sender, subject and a short preview of what is new, and opens a
  conversation only if it needs to. New email is reviewed at most once an hour.
- **Once a day** it also looks back two weeks for what slipped through, such as a question to the owner
  that nobody answered.
- **Speaking up** has one way out: a `suggest` tool that saves an idea with what it noticed, why it
  matters, a link to the email, and "now" or "summary". `pnpm ideas` shows them. There are no push
  notifications yet.

## Steps

Each step is one pull request that works by itself.

### 1. Connect

- `pnpm connect gmail` opens Google's sign-in page, receives the answer on this computer and saves the
  permission. `pnpm disconnect gmail` cancels it at Google and deletes everything that came from it.
- A `connections` table with the company, the app, the account and the refresh token. The token is
  encrypted (AES-256-GCM) with a key that is not in the database. Access tokens stay in memory.
- **Done when** a test search works, still works two hours later, and an attempt to create a draft is
  refused by Google.
- **This step answers the open questions first**, before we build on them (see below).

### 2. Read

- Two read-only tools, `search_email` and `read_email`. They use `search` and `read` of our Gmail
  connector (done, ADR-0009), with our own short descriptions.
- Switch to a model host that keeps no prompts. **The free model must not see real email**, so the
  worker refuses to use these tools with it.
- **Done when** "Is there anything I still need to answer?" gives a correct answer in `pnpm chat`.

### 3. Notice

- The 15-minute check, the hourly review, the daily look back, the `suggest` tool and an `ideas` table.
- Messages to the agent say whether they come from the owner or from a schedule. A scheduled review can
  never save something as "the owner said".
- Conversations from reviews hold email text, so they are deleted after 7 days. Ideas keep a short
  description and a link.
- **Done when** it runs for two days unattended, survives a restart, and never brings up the same thing
  twice.

### 4. Judge

- Use it for two weeks. Mark each idea **useful** or **not useful**, and write down anything important it
  missed.

| | Target |
| --- | --- |
| Ideas that were useful | More than 60% |
| Important things missed | At most 1 a week |
| Ideas | 3 a day or fewer, and none on a quiet day |

- Try two or three models on the same days. This shows what good judgement costs.
- **If it works,** add drafting replies with approval. **If it does not,** fix the judgement before
  adding anything else. More apps would only add more noise.

## Safety

| Risk | What stops it |
| --- | --- |
| An email contains hidden instructions | It can only read, cannot open web addresses, and can only save notes and ideas. The worst case is a wrong idea |
| The database leaks | Tokens are useless without the separate key |
| Email ends up with a model host | Only hosts that neither keep prompts nor train on them |
| Cost runs away | The existing spending cap, and no AI when nothing is new |

The project rules require company isolation before a real customer's data. This is the founder's own
account on the founder's own computer, so it can come first. [ADR-0008](../adr/0008-connecting-apps-and-gmail.md) records that exception,
together with the token storage.

## Before anyone else connects

Separate work, not part of this plan:

- Company isolation enforced by the database, and a real sign-in.
- A second Google project. With up to 100 test users there is no review, but they sign in again every
  7 days. Beyond that: Google's review and a yearly outside security assessment.
- Protection against hidden instructions that satisfies Google: Model Armor, or our own, documented.
- **Legal advice on Google's AI terms.** They forbid keeping "memory indexes, user profiles" and
  "findings" about its services for more than 30 days. It is unclear whether that covers what NiloBot
  learns about a business from email. If it does, it affects how long-term memory may work for
  everything learned from Google apps.

## What we need from the founder

1. A Google Cloud project with the user type **Personal**, created with the account to connect. Turn on
   the Gmail API and the Gmail MCP API. Create a **Desktop** client with "Use this client for an
   AI-powered agent" switched on. We do this together in step 1.
2. About $10 of OpenRouter credit, before step 2.

## Open questions

Answered in step 1, on 2026-12-28:

- Searching works with read permission alone. Creating a draft is refused: "insufficient
  authentication scopes".
- Personal mode works with a normal @gmail.com account.

Still open:

- Do the February rules cover ordinary Gmail accounts, or only Workspace? This decides whether we have to
  move back to MCP (ADR-0009).

## Sources

- [Gmail MCP server](https://developers.google.com/workspace/gmail/api/guides/configure-mcp-server) and
  [its tools](https://developers.google.com/workspace/gmail/api/reference/mcp.md.txt)
- [Workspace AI Tools Addendum](https://workspace.google.com/terms/ai-tools)
- [Usage limits and dates](https://developers.google.com/workspace/gmail/api/reference/quota)
- [Personal and test projects](https://support.google.com/cloud/answer/15549945)
- [Protecting against hidden instructions](https://developers.google.com/workspace/guides/configure-mcp-security)
- [Google's review](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)
