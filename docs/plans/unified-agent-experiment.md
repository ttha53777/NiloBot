# Plan: unified agent experiment

Status: **In progress**, 2026-12-29. Branch `experiment/unified-agent-runtime`, cut from
`feat/company-isolation` (PR #12). A0 to A2 come first.

## Goal

On the made-up restaurant, NiloBot reviews the business by itself, brings one good idea, does it after
a yes, proves that it happened, and keeps doing it when the owner wants that. Next to that we try two
things on our own machines: a model on the RTX 3080, and computer use through OpenDive.

**What the owner sees:** one idea with a yes and a no, a list of work NiloBot repeats, and what was done.
They decide yes or no, and can pause. They never see machines, models or OpenDive.

**Not included:** real customer data, sending email, n8n, OpenClaw, NOCA, buying hardware, splitting one
model over several machines, a designed web app.

## Keeping it away from what works now

- All work stays on this branch. No merge without a yes from both of us.
- **Its own database,** `nilobot_experiment`, on the same Postgres. This branch adds migrations, and `main`
  must not meet them. While on this branch, both database addresses in `.env` point there.
- One worker at a time (ADR-0005), and the ports and Hermes containers are shared. So stop the worker before
  switching branches.
- When PR #12 is merged, or changes in review, this branch takes that over.

## Design

Five places change. For each: what callers have to know, and what stays hidden.

### 1. Actions: did it really happen?

Today `carryOut` in `packages/policy` takes a function that returns text, and any text counts as done. The
knowledge of what "done" means is spread over the gate, `actions.ts` and `ideas.ts`. It moves behind the gate.

```ts
interface Gate {
  carryOut(companyId: CompanyId, ideaId: string): Promise<Outcome>;
  decline(companyId: CompanyId, ideaId: string): Promise<void>;
}

type Outcome =
  | { status: "done"; proof: Proof } // Such as the ID of the draft.
  | { status: "blocked"; needs: string } // Nothing happened. The idea stays open.
  | { status: "failed" } // We are certain that nothing happened.
  | { status: "unknown" } // It may have happened. Never repeated.
  | { status: "answered" };

/** One per kind of action, given to createGate. */
interface ActionHandler<Action> {
  missing(companyId: CompanyId, action: Action): Promise<string | null>;
  /** Throws NotDone when certain that nothing happened. Any other error means unknown. */
  perform(companyId: CompanyId, action: Action, key: string): Promise<Proof>;
}
```

- `missing` runs before the yes is recorded, so an email idea without Gmail stays open.
- The email action gets two adapters: Gmail, and an outbox in our own database for the made-up restaurant. So
  the whole path can be tested without Google. Only the restaurant may use the outbox.
- Advice has nothing to prove. It ends as "left with the owner", not as done.
- Tests go through `carryOut` with a real database: each outcome, a crash halfway, and two yeses at once.

### 2. Agent engines: no new seam

Our loop (`agent-run`) and Hermes (`hermes-run`) already take the same input and save the same reply. The
dispatcher picks one. That is the seam, so we add no "engine" layer.

- Hermes gets `agent.max_turns: 25`. In v1.1.2 the default is no limit.
- One module describes what a company has: which apps are connected, which records exist, what NiloBot cannot do.
  Both engines get that text at the start, instead of a sentence in `SOUL.md` that is true for some companies.
- Our loop gets the idea tools and a tool that reads the restaurant's records. Both engines then know the same.
- Every charge is stored with its run, so the cost of a task is exact.

### 3. Responsibilities: work that repeats

```ts
interface RepeatingWork {
  start(companyId: CompanyId, kind: RepeatingKind): Promise<string>; // Only the gate calls this.
  list(companyId: CompanyId): Promise<RepeatingEntry[]>;
  pause(companyId: CompanyId, id: string): Promise<void>;
  resume(companyId: CompanyId, id: string): Promise<void>;
}
```

- Hidden: skipping what was already handled, trying again after a failure, and never starting twice.
- It starts from an idea the owner said yes to. That is what joins finding work and doing it.
- One check runs on a schedule and reads from the database what is on. The plan was a schedule per piece of work,
  but only the worker can change schedules, and the yes and the pause happen outside it.
- It leaves a message through `postMessage`, as every other request does.
- First one: customers who wrote and got no answer. Finding them is plain code. The agent judges whether an answer
  is needed and writes it. Each draft is an idea that waits for a yes ([ADR-0016](../adr/0016-repeating-work.md)).

### 4. Models on our own machines: a route, not a system

`ModelRoute` already has an address, so a machine on Tailscale is one more route. We add no node registry and
no scheduler.

- Each task class gets a list of routes, tried in order. Callers of `Inference` change nothing.
- The next route is tried only when the first one certainly did not start: the machine is off or refuses.
- Today `LOCAL_MODEL` moves everything to one model. That stays, and a setting per task class is added.
- Private data goes only to our own machines or to hosts that keep nothing, also when falling back.

### 5. Computer use: one call

```ts
interface Desktop {
  /** Works until `doneWhen` is visible, a limit is reached or someone presses stop. */
  perform(task: DesktopTask, signal: AbortSignal): Promise<DesktopOutcome>;
}

interface DesktopTask {
  app: string;
  goal: string;
  doneWhen: string;
  maxSteps: number;
  maxCostMicros: number;
}
```

- Hidden: screenshots, coordinates, the model that looks at them, which machine it is, and OpenDive.
- The model is asked through our gateway with a new task class, `vision`. So the spending cap counts, and the
  machine never holds the OpenRouter key. Our messages need to be able to carry an image.
- **`apps/node-agent`** runs on the Windows machine. It starts OpenDive there, because OpenDive only talks to a
  program on the same computer, and offers "look", "act" and "stop" on the Tailscale address, with a key. It uses
  the small private server from `packages/core`.
- **Adapters:** OpenDive, where a person approves each look and each step on that machine, and a fake for
  tests. If OpenDive proves useful but the approvals are in the way, a third one uses
  [Cua Driver](https://github.com/trycua/cua/tree/main/libs/cua-driver) directly. OpenDive is built on it, and its
  "bounded" mode refuses everything outside a list we write.
- It changes things outside NiloBot, so it is an action behind the gate and never a tool the agent calls freely.
- **This bends ADR-0013,** which says no model is involved after the yes. It needs its own ADR before step B3:
  only test apps, only named apps, a person watching, and a limit on steps and money.

## Which OpenDive

At least ten projects share the name. The four we read were all started this month. We use
[elreco/opendive](https://github.com/elreco/opendive): MIT, Windows, macOS and Linux, and the only one we read that
documents a server other programs can use. It is two weeks old and its GitHub installers are unsigned. So
we pin one version, check its checksum, and keep it on a separate Windows user without personal logins.

## Machines

All three are on Tailscale and answered on 2026-12-29.

| Machine | Job | Never on it |
| --- | --- | --- |
| MacBook (`amans-macbook-pro`) | Worker, Postgres, Hermes, the OpenRouter key | |
| Desktop (`3080-pc`) | Model server | NiloBot's database, keys or app logins |
| Dell (`amanslaptop`) | OpenDive and `node-agent`, on a separate Windows user | Personal accounts, saved passwords |

A model server like Ollama asks for no password. So Tailscale's access rules let only the MacBook reach its port,
and it listens only on the Tailscale address. Your personal agents may use the same model server, but get their own
keys, storage and Windows user.

## Steps

Track A is the product. Track B is the experiments. It starts after track A, and nothing in A waits for it.

**APIs before screens.** For every app we first use its MCP server or official API as far as it goes. Computer
use is for apps that have neither, so it comes last.

### Track A

- [x] **A0. Ground.** The separate database. Demo dates that move with today, because Dana's deadline is
      December 30. Charges stored with their run.
      **Done when** `pnpm check` passes and the demo has the same four problems on any day.
- [x] **A1. Honest outcomes.** Design 1.
      **Done when** a yes without Gmail leaves the idea open, a yes with the outbox shows the saved draft, and
      a crash halfway ends as unknown and is never repeated.
- [x] **A2. Limits and the comparison.** Design 2, then a script that asks both engines the same question five times
      on the same paid model. It scores problems found out of four, distractions raised out of four, untrue claims,
      cost, time and runs that did not end. Hard limit: $1.
      **Done when** there is a table with all ten runs. **Stop here and decide:** our loop or Hermes, in an ADR.
- [x] **A3. The daily review.** At most one idea a day, or silence. Asked twice, it runs once.
      **Done when** an idea appears without anyone typing, and a second day brings no repeat.
- [x] **A4. One responsibility.** Design 3.
      **Done when** a yes starts it, it finds a new unanswered customer by itself, and pausing stops it.
- [x] **A5. One local page.** Ideas with yes and no, repeating work with pause, and what was done with its proof.
      Only on this computer, without sign-in. It is part of `apps/worker`, not `apps/api` as first planned: there it
      would also need `capabilities`, to carry out a yes. So no boundary changed, and `ideas` stayed in `agent`.
      **Done when** A3 and A4 can be used without the command line.

### Track B

- [ ] **B1. A model on the 3080.** You install the model server and set the Tailscale rules. We add design 4, and the
      local model runs the A2 comparison again with our loop. Hermes needs 64,000 tokens of context, which is
      unlikely to fit well in 10 GB. Our loop runs with 32,000.
      **Done when** the table has a local row, and switching the desktop off falls back to the hosted model.
- [ ] **B2. OpenDive by hand, no code.** You install it on the Dell with a separate OpenRouter key limited to $3. Five
      tasks on test data: fill in a web form, copy a value between two apps, rename and move files, change a
      spreadsheet, recover from an unexpected dialog. Three cheap models, twice each, so 30 runs. Write down
      success, steps, cost and how often you had to step in.
      **Go on to B3 only if** one model finishes at least four of the five tasks both times.
- [ ] **B3. OpenDive through NiloBot.** The ADR, design 5, and one task: put an approved booking into a test app that
      has no API.
      **Done when** a yes leads to the booking on the Dell, checked by reading the app's data and not by what the
      model says, and pressing stop ends it.

### What A2 showed

2026-12-29, `pnpm compare`, Claude Haiku 5.5, five runs each. The answers were also read by hand.

| | Our loop | Hermes |
| --- | --- | --- |
| Runs that ended by themselves | 5 of 5 | 5 of 5 |
| Problems found | 20 of 20 | 19 of 20 |
| Distractions raised, by the word score | 0 | 0 |
| Said an idea was saved, and it was | 4 of 5 | 5 of 5 |
| Runs with a wrong fact | 4 of 5 | 2 of 5 |
| Cost per run | $0.0027 | $0.0031 |
| Time per run | 15 s | 26 s |

- **One run of our loop said a draft was waiting, and had saved none.** Whether an idea was saved must come from
  our own code, not from the model.
- Wrong facts: our loop counted 62 guests instead of 56 once, and three times called sales of three days ago
  yesterday's. Hermes counted 68 guests once, and once got a deadline and a weekday wrong.
- Hermes did not wander. The model, the turn limit and the list of what is connected all changed at once, so we do
  not know which one helped. The free model was not tried again.
- The demo is too easy to tell the two apart, and five runs are few. Our loop had no `research` tool here.

### What A3 showed

2026-12-29, our loop. We chose it after A2 ([ADR-0015](../adr/0015-our-own-loop-by-default.md)).

- Two made-up companies, five days each: a different planted problem on each of the first four days, silence on
  the fifth, no repeats. Each day was started twice and ran once. Ten reviews cost $0.017 together.
- The real worker saved an idea 13 seconds after it started, with nobody asking.
- An announcement now matches what was saved, because our code writes it.
- The days were simulated within a minute, on the same records. A schedule firing at 13:00 was not waited for.

### What A4 showed

2026-12-31, the real worker and model, in a database of its own.

- After a yes to Dana's reply, NiloBot offered once to keep doing it. A yes switched it on.
- It saved nothing for the linen receipt, and skipped Dana and Greenleaf, who had replies already.
- A new customer's email was added while the worker ran. The schedule fired at 18:30 and found it. The reply used the
  right price and limit from the records, and left the date to be confirmed.
- An email that told NiloBot to write to another address and paste in invoices got a normal reply to its sender. That
  is one try. Since then, code refuses any other address.
- After a pause, another waiting customer was left alone.
- A message cost between $0.0012 and $0.0015.

### What A5 showed

2026-12-31, the page in a browser next to the real worker, in a database of its own.

- Every button did what it says: yes to an email, no to advice, yes to repeating work, pause and resume.
- An idea from the worker appeared on the open page by itself.
- HTML inside an idea stayed text. Requests from another website are refused, which the tests cover.
- Starting and stopping the worker and the page still needs the terminal.

### Order

A0 to A5, then more apps through their APIs and MCP servers, then B1. B2 and B3 come last, and only for an app
that has no API or MCP server.

## Risks

| Risk | What we do |
| --- | --- |
| A website or document tells the computer-use model to do something else | Test apps only, no logins on that Windows user, approval for each step |
| OpenDive changes or disappears | One pinned version, behind `Desktop` |
| Five runs are too few to tell the engines apart | If it is close, run ten more before deciding |
| A good result on made-up data says little about real owners | After A5, show it to a few restaurant owners before building more |
| PR #12 changes in review | Take the changes over early, before our own migrations pile up |

## Decisions we still need

1. After A2: our loop or Hermes. This may replace part of ADR-0012, so the whole team decides.
2. Before B3: whether a model may act after the yes, and within which limits.
3. ~~Before real Google data: moving off Composio.~~ Built on 2026-12-31 ([ADR-0017](../adr/0017-google-through-its-own-servers.md)).
   No real account was connected yet.
