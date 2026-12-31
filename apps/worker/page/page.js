// The owner's page. Everything shown may hold text that a stranger wrote, so it only ever goes in as
// text, never as HTML.
const $ = (id) => document.getElementById(id);
const WORK = {
  unanswered_customers: {
    name: "Write a reply for people who got no answer",
    about:
      "I look every 15 minutes for anyone who has waited a day. You say yes or no to each reply.",
  },
};
const REFRESH_MS = 10_000;

let shown = "";
let isBusy = false;

/** `el("p", { class: "quiet" }, "text", child)` */
function el(tag, attributes, ...children) {
  const made = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes ?? {})) {
    if (name === "onclick") made.addEventListener("click", value);
    else made.setAttribute(name, value);
  }
  made.append(...children.filter(Boolean));
  return made;
}

async function call(method, path) {
  const response = await fetch(path, { method });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return response.json();
}

async function refresh() {
  const state = await call("GET", "/api/state");
  const text = JSON.stringify(state);
  if (text === shown) return; // Drawing it again would close what the owner opened.
  // What the last button did is old news once something else changed.
  if (shown) $("message").textContent = "";
  shown = text;
  $("company").textContent = state.company;
  document.title = state.idea ? `1 idea for ${state.company}` : `${state.company}, NiloBot`;
  drawSwitch(state.isPaused);
  drawIdea(state);
  drawRepeating(state.repeating);
  drawAnswered(state.answered);
}

/** Does what a button asks, once, and says how it went. */
async function press(path, describe) {
  if (isBusy) return;
  isBusy = true;
  for (const button of document.querySelectorAll("button")) button.disabled = true;
  $("message").textContent = "";
  try {
    $("message").textContent = describe(await call("POST", path));
  } catch {
    $("message").textContent =
      "I lost the connection, so I do not know if that worked. Check the list below before you try again.";
  }
  shown = ""; // Draws everything again, also the buttons.
  isBusy = false;
  await tryRefresh();
  document.querySelector("h1")?.focus();
}

async function tryRefresh() {
  if (isBusy) return;
  try {
    await refresh();
    document.body.classList.remove("offline");
    if ($("message").dataset.offline) {
      delete $("message").dataset.offline;
      $("message").textContent = "";
    }
  } catch {
    if ($("message").textContent) return;
    $("message").dataset.offline = "yes";
    $("message").textContent = "This page has stopped. Start it again with pnpm page.";
  }
}

function drawSwitch(isPaused) {
  $("paused").hidden = !isPaused;
  const button = el(
    "button",
    {
      id: "switch",
      onclick: () =>
        isPaused
          ? press("/api/resume", () => "NiloBot is on again.")
          : press("/api/pause", () => ""),
    },
    isPaused ? "Switch NiloBot on" : "Pause NiloBot",
  );
  $("switch").replaceWith(button);
}

function drawIdea({ idea, more, isPaused }) {
  if (!idea) {
    $("idea").replaceChildren(
      el("h1", { tabindex: "-1" }, "Nothing needs you right now."),
      el("p", { class: "quiet" }, "When I find something worth your time, it appears here."),
    );
    return;
  }
  const { id, noticed, evidence, why, action, answerBy } = idea;
  $("idea").replaceChildren(
    el("h1", { tabindex: "-1" }, noticed),
    el("p", {}, why),
    el("p", { class: "quiet break" }, `Where I saw it: ${evidence}`),
    drawAction(action),
    ...(answerBy
      ? [
          el(
            "p",
            { class: "quiet" },
            `Answer by ${new Date(answerBy).toLocaleDateString([], { dateStyle: "long", timeZone: "UTC" })}. After that I close it.`,
          ),
        ]
      : []),
    el(
      "div",
      { class: "buttons" },
      el(
        "button",
        {
          class: "yes",
          ...(isPaused && { disabled: "" }),
          onclick: () => press(`/api/ideas/${id}/yes`, describeOutcome),
        },
        {
          email_draft: "Yes, save this draft",
          advice: "Yes, I will do it",
          repeat: "Yes, keep doing it",
        }[action.kind],
      ),
      el(
        "button",
        {
          onclick: () => press(`/api/ideas/${id}/no`, () => "Fine. I will not suggest this again."),
        },
        "No",
      ),
      action.kind === "email_draft" && el("span", { class: "quiet" }, "Nothing is sent."),
    ),
    ...(more > 0 ? [el("p", { class: "quiet" }, `${more} more after this.`)] : []),
  );
}

function drawAction(action) {
  switch (action.kind) {
    case "email_draft":
      return el(
        "div",
        { class: "sheet" },
        el(
          "dl",
          {},
          el("dt", {}, "To"),
          el("dd", {}, action.to),
          el("dt", {}, "Subject"),
          el("dd", {}, action.subject),
        ),
        el("p", { class: "text" }, action.body),
      );
    case "advice":
      return el("div", { class: "sheet" }, el("p", { class: "text" }, action.text));
    case "repeat":
      return el(
        "div",
        { class: "sheet" },
        el("p", {}, WORK[action.work].name),
        el(
          "p",
          { class: "quiet" },
          `${WORK[action.work].about} You can pause it here at any time.`,
        ),
      );
  }
}

function describeOutcome(outcome) {
  switch (outcome.status) {
    case "done":
      return {
        gmail: "Done. The draft is in your Gmail. Nothing was sent.",
        outbox: "Done. The draft is in the demo outbox. Nothing was sent.",
        repeating_work: "Done. I keep looking from now on.",
      }[outcome.proof.where];
    case "with-owner":
      return "Good. I will leave it with you.";
    case "blocked":
      return `Not yet. ${outcome.needs} The idea stays open.`;
    case "expired":
      return "That came too late, so I did nothing.";
    case "failed":
      return "That did not work, and nothing was changed. You can still do it yourself.";
    case "unknown":
      return "Something went wrong halfway. It may have happened, so check before you do it yourself.";
    default:
      return "This was already answered.";
  }
}

function drawRepeating(all) {
  $("repeating").hidden = all.length === 0;
  const items = all.map(({ id, kind, status, gaveUpOn }) => {
    const isActive = status === "active";
    const button = isActive
      ? el(
          "button",
          {
            onclick: () =>
              press(
                `/api/repeating/${id}/pause`,
                () => "Paused. Replies I already suggested stay open.",
              ),
          },
          "Pause",
        )
      : el(
          "button",
          {
            onclick: () =>
              press(`/api/repeating/${id}/resume`, () => "I am looking again from now on."),
          },
          "Resume",
        );
    return el(
      "li",
      {},
      el(
        "div",
        { class: "row" },
        el(
          "div",
          {},
          el("h3", {}, WORK[kind].name),
          el("p", { class: "quiet" }, isActive ? WORK[kind].about : "Paused. I am not looking."),
        ),
        button,
      ),
      gaveUpOn.length > 0 &&
        el(
          "p",
          { class: "warn break" },
          `I could not write a reply to ${gaveUpOn.join(", ")}. Please answer yourself.`,
        ),
    );
  });
  $("repeating").replaceChildren(el("h2", {}, "What I keep doing"), el("ul", {}, ...items));
}

const RESULTS = {
  doing: "Working on it",
  declined: "You said no",
  failed: "Did not work. Nothing was changed",
  unknown: "May have happened. Please check",
  with_owner: "Left with you",
  expired: "Closed. Nobody answered in time",
};
const PROOFS = {
  gmail: "Draft in your Gmail",
  outbox: "Draft in the demo outbox",
  repeating_work: "Switched on",
};

function drawAnswered(all) {
  $("answered").hidden = all.length === 0;
  const items = all.map(({ noticed, action, status, proof, answeredAt }) => {
    const when = answeredAt
      ? new Date(answeredAt).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })
      : "";
    const result = status === "done" ? PROOFS[proof?.where] : RESULTS[status];
    const isTrouble = status === "failed" || status === "unknown";
    return el(
      "li",
      {},
      el("h3", {}, noticed),
      el("p", { class: isTrouble ? "warn" : "quiet" }, [result, when].filter(Boolean).join(" · ")),
      action.kind !== "repeat" &&
        el(
          "details",
          {},
          el("summary", {}, action.kind === "advice" ? "Show the advice" : "Show the email"),
          drawAction(action),
          proof && el("p", { class: "quiet break" }, `Proof: ${PROOFS[proof.where]}, ${proof.id}`),
        ),
    );
  });
  $("answered").replaceChildren(el("h2", {}, "What you answered"), el("ul", {}, ...items));
}

await tryRefresh();
setInterval(tryRefresh, REFRESH_MS);
