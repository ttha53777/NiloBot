import { expect, it } from "vitest";
import { describeSituation } from "./situation.js";

it("says plainly that nothing is connected, and that searching will not help", () => {
  const text = describeSituation({ apps: [], records: [], recordsAt: "" });
  expect(text).toContain("Connected apps: none");
  expect(text).toContain("Business records: none");
  expect(text).toMatch(/list is complete/);
});

it("names every app and record, and where the records are", () => {
  const text = describeSituation({
    apps: ["Gmail", "Calendly"],
    records: ["about.md", "inbox.md"],
    recordsAt: "in /opt/business",
  });
  expect(text).toContain("Connected apps: Gmail, Calendly");
  expect(text).toContain("Business records, in /opt/business: about.md, inbox.md");
});
