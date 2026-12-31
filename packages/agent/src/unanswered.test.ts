import { expect, it } from "vitest";
import { findUnanswered, type Mailbox } from "./unanswered.js";

const NOW = new Date("2026-12-31T12:00:00Z");
const received = (id: string, from: string, at: string) => ({
  id,
  from,
  at: new Date(at),
  where: `message ${id}`,
});
const find = (mail: Partial<Mailbox>, seen: string[] = []) =>
  findUnanswered({ received: [], sent: [], ...mail }, new Set(seen), NOW).map(({ id }) => id);

it("finds who waited a full day without an answer, longest first", () => {
  expect(
    find({
      received: [
        received("new", "ann@x.example", "2026-12-31T09:00:00Z"),
        received("two-days", "bob@x.example", "2026-12-29T09:00:00Z"),
        received("four-days", "dana@x.example", "2026-12-27T09:00:00Z"),
      ],
    }),
  ).toEqual(["four-days", "two-days"]);
});

it("counts only an answer that came after the message", () => {
  const mail = { received: [received("m", "Dana@X.example", "2026-12-27T09:00:00Z")] };
  const sent = (at: string) => [{ to: "dana@x.example", at: new Date(at) }];
  expect(find({ ...mail, sent: sent("2026-12-26T09:00:00Z") })).toEqual(["m"]);
  expect(find({ ...mail, sent: sent("2026-12-28T09:00:00Z") })).toEqual([]);
});

it("takes one message per person: the newest", () => {
  const first = received("first", "dana@x.example", "2026-12-27T09:00:00Z");
  const again = received("again", "dana@x.example", "2026-12-31T09:00:00Z");
  expect(find({ received: [first, again] })).toEqual(["again"]);
});

it("does not come back to a message, but does to a later one from the same person", () => {
  const first = received("first", "dana@x.example", "2026-12-26T09:00:00Z");
  const later = received("later", "dana@x.example", "2026-12-29T09:00:00Z");
  const justNow = received("just-now", "dana@x.example", "2026-12-31T09:00:00Z");
  expect(find({ received: [first] }, ["first"])).toEqual([]);
  expect(find({ received: [first, later] }, ["first"])).toEqual(["later"]);
  // The day of waiting starts again.
  expect(find({ received: [first, justNow] }, ["first"])).toEqual([]);
});

it("leaves out machines and what is too old to answer", () => {
  expect(
    find({
      received: [
        received("a", "noreply@pos.example", "2026-12-28T09:00:00Z"),
        received("b", "no-reply+7@pos.example", "2026-12-28T09:00:00Z"),
        received("c", "news@weekly.example", "2026-12-28T09:00:00Z"),
        received("d", "old@x.example", "2026-12-01T09:00:00Z"),
      ],
    }),
  ).toEqual([]);
});
