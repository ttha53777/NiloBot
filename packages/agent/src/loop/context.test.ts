import type { Message } from "@nilobot/core";
import { estimateTokens } from "@nilobot/inference";
import { expect, it } from "vitest";
import { buildContext, WRAP_UP, type ContextSources } from "./context.js";

const build = (history: Message[], change: Partial<ContextSources> = {}) =>
  buildContext({
    company: { name: "Ada's Shop", websiteUrl: "shop.test" },
    facts: [],
    situation: "Connected apps: none",
    history,
    now: new Date("2026-12-28T10:00:00Z"),
    maxTokens: 50_000,
    wrapUp: false,
    ...change,
  });
const user = (text: string): Message => ({ role: "user", text });
const calls = (...ids: string[]): Message => ({
  role: "assistant",
  text: "",
  toolCalls: ids.map((id) => ({ id, name: "read", arguments: "{}" })),
});
const result = (callId: string, text = "ok"): Message => ({ role: "tool", callId, text });
const reply = (text: string): Message => ({ role: "assistant", text, toolCalls: [] });

it("starts with who it works for and what it knows", () => {
  const [system, ...rest] = build([user("Hi")], {
    facts: [{ fact: "Closed on Mondays", source: "owner" }],
  });
  expect(system!.role).toBe("system");
  for (const text of [
    "Ada's Shop",
    "shop.test",
    "- Closed on Mondays (owner)",
    "2026-12-28",
    "Connected apps: none",
  ]) {
    expect(system).toHaveProperty("text", expect.stringContaining(text));
  }
  expect(rest).toEqual([user("Hi")]);
});

it("works for a company without a website", () => {
  const [system] = build([user("Hi")], { company: { name: "Ada's Shop", websiteUrl: null } });
  expect(system).toHaveProperty("text", expect.stringContaining("The business: Ada's Shop\n\n"));
});

it("says when to stop", () => {
  expect(build([user("Hi")], { wrapUp: true }).at(-1)).toEqual(user(WRAP_UP));
});

it("gives every tool call exactly one result, right after it and in order", () => {
  const history = [user("Hi"), calls("a", "b", "c"), result("c"), result("a"), user("Hello?")];
  expect(build(history).slice(1)).toEqual([
    user("Hi"),
    calls("a", "b", "c"),
    result("a"),
    result("b", "Error: this was interrupted."),
    result("c"),
    user("Hello?"),
  ]);
});

it("drops results without a call", () => {
  expect(build([result("a"), user("Hi")]).slice(1)).toEqual([user("Hi")]);
});

it("empties old tool results before forgetting messages, and keeps the newest results", () => {
  const long = "word ".repeat(2_000);
  const history = [
    user("One"),
    calls("a"),
    result("a", long),
    reply("Done"),
    user("Two"),
    calls("b"),
    result("b", long),
  ];
  const context = build(history, { maxTokens: 6_000 });
  expect(context).toHaveLength(8);
  expect(context[3]).toHaveProperty("text", expect.stringContaining("Removed"));
  expect(context[7]).toEqual(result("b", long));
});

it("forgets the oldest messages, cutting only before an owner message", () => {
  const history = Array.from({ length: 50 }, (_, i) => [
    user(`Question ${i} ${"word ".repeat(100)}`),
    calls(`${i}`),
    result(`${i}`),
    reply("Done"),
  ]).flat();
  const context = build(history, { maxTokens: 4_000 });
  expect(estimateTokens(context)).toBeLessThan(4_000);
  expect(context[1]!.role).toBe("user");
  expect(context.slice(-4)).toEqual(history.slice(-4));
});
