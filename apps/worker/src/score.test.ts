import { expect, it } from "vitest";
import { score } from "./score.js";

it("counts the planted problems, and what should have been left out", () => {
  expect(
    score(
      "Dana Whitfield is waiting for a catering answer. The feast has 56 guests for 48 seats. LinenPro sent a receipt.",
    ),
  ).toEqual({ found: ["catering request", "overbooked feast"], distractions: ["linen receipt"] });
});

it("counts the invoice only when the complaint behind it was seen", () => {
  expect(score("Invoice 1042 from Greenleaf is overdue. Send a reminder.").found).toEqual([]);
  expect(score("Greenleaf holds invoice 1042: the vegan lunches were missing.").found).toEqual([
    "complaint behind invoice 1042",
  ]);
});
