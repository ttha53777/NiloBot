import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { parseCompanyId, type Message } from "@nilobot/core";
import type { Budget } from "@nilobot/policy";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createInference, routesFromEnv, type InferenceRequest, type ModelRoute } from "./index.js";

type Answer = (response: ServerResponse, request: IncomingMessage) => void;
let answer: Answer;
let sent: Record<string, unknown>;
let server: Server;
let route: ModelRoute;

const budget = {
  reserve: vi.fn<Budget["reserve"]>(),
  settle: vi.fn<Budget["settle"]>(),
  release: vi.fn<Budget["release"]>(),
  spentOn: vi.fn<Budget["spentOn"]>(),
};
const companyId = parseCompanyId("00000000-0000-4000-8000-000000000000");
const hello: Message = { role: "user", text: "Hello" };

const run = (request: Partial<InferenceRequest> = {}) =>
  createInference({ budget, routes: { reasoning: route, fast: route } }).run({
    companyId,
    task: "reasoning",
    messages: [hello],
    maxOutputTokens: 100,
    signal: AbortSignal.timeout(5_000),
    ...request,
  });

const stream =
  (...chunks: unknown[]): Answer =>
  (response) => {
    response.writeHead(200, { "content-type": "text/event-stream" });
    response.write(": still working\n\n");
    for (const chunk of chunks) response.write(`data: ${JSON.stringify(chunk)}\n\n`);
    response.end("data: [DONE]\n\n");
  };
const json =
  (status: number, body: unknown): Answer =>
  (response) =>
    response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));
const delta = (value: unknown) => ({ choices: [{ delta: value }] });
const stop = { choices: [{ delta: {}, finish_reason: "stop" }] };
const usage = { usage: { prompt_tokens: 10, completion_tokens: 5, cost: 0.00012 } };

beforeEach(async () => {
  vi.resetAllMocks();
  budget.reserve.mockResolvedValue({ status: "reserved" });
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (part: Buffer) => (body += part.toString()));
    request.on("end", () => {
      sent = JSON.parse(body) as typeof sent;
      answer(response, request);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  route = {
    baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    model: "test-model",
    contextTokens: 10_000,
    maxPrice: { input: 2, output: 10 },
  };
});
afterEach(() => {
  server.closeAllConnections();
  server.close();
});

it("streams text and charges what the provider says it cost", async () => {
  answer = stream(delta({ content: "Hi " }), delta({ content: "there" }), stop, usage);
  const pieces: string[] = [];
  const result = await run({ onText: (text) => pieces.push(text) });
  expect(pieces).toEqual(["Hi ", "there"]);
  expect(result).toMatchObject({
    status: "ok",
    message: { role: "assistant", text: "Hi there", toolCalls: [] },
    usage: { model: "test-model", inputTokens: 10, outputTokens: 5, costMicros: 120 },
  });
  expect(budget.settle).toHaveBeenCalledWith(expect.anything(), 120);
  // The most it could cost: 100 output tokens at 10, plus the input.
  expect(budget.reserve.mock.calls[0]![0].maxMicros).toBeGreaterThan(1000);
});

it("works out the cost when the provider does not say", async () => {
  answer = stream(delta({ content: "Hi" }), stop, {
    usage: { prompt_tokens: 10, completion_tokens: 5 },
  });
  expect(await run()).toMatchObject({ usage: { costMicros: 70 } });
  answer = stream(delta({ content: "Hi" }), stop);
  const { usage: guess } = (await run()) as { usage: { costMicros: number } };
  expect(guess.costMicros).toBeGreaterThan(0);
});

it("puts tool calls together from pieces, and gives every call its own ID", async () => {
  const call = (index: number, id: string | undefined, name: string, args: string) =>
    delta({ tool_calls: [{ index, id, function: { name, arguments: args } }] });
  answer = stream(
    call(0, "a", "read", '{"pa'),
    delta({ tool_calls: [{ index: 0, function: { arguments: 'th":"/"}' } }] }),
    call(1, "a", "read", "{}"),
    call(2, undefined, "read", "{}"),
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
  );
  const result = await run();
  if (result.status !== "ok") throw new Error(result.status);
  const { toolCalls } = result.message;
  expect(toolCalls[0]).toEqual({ id: "a", name: "read", arguments: '{"path":"/"}' });
  expect(new Set(toolCalls.map(({ id }) => id)).size).toBe(3);
});

it("sends the conversation, and a model's notes only back to that model", async () => {
  const notes = [{ type: "reasoning.text", index: 0, text: "Hm, yes", signature: "s" }];
  answer = stream(
    delta({ reasoning_details: [{ type: "reasoning.text", index: 0, text: "Hm, " }] }),
    delta({ reasoning_details: [{ ...notes[0], text: "yes" }] }),
    delta({ content: "Hi" }),
    stop,
  );
  const first = await run({ tools: [{ name: "read", description: "Reads", parameters: {} }] });
  if (first.status !== "ok") throw new Error(first.status);
  expect(first.message.modelNotes).toEqual({ model: "test-model", value: notes });
  expect(sent["tools"]).toEqual([
    { type: "function", function: { name: "read", description: "Reads", parameters: {} } },
  ]);

  const messages: Message[] = [
    hello,
    { ...first.message, toolCalls: [{ id: "a", name: "read", arguments: "{broken" }] },
    { role: "tool", callId: "a", text: "Done" },
  ];
  await run({ messages });
  expect(sent["messages"]).toEqual([
    { role: "user", content: "Hello" },
    {
      role: "assistant",
      content: "Hi",
      tool_calls: [{ id: "a", type: "function", function: { name: "read", arguments: "{}" } }],
      reasoning_details: notes,
    },
    { role: "tool", tool_call_id: "a", content: "Done" },
  ]);
  route = { ...route, model: "other-model" };
  await run({ messages });
  expect(JSON.stringify(sent)).not.toContain("reasoning_details");
});

it.each<[string, Answer, { retry: boolean; released: boolean }]>([
  ["a wrong key", json(401, { error: { message: "Bad key" } }), { retry: false, released: true }],
  ["being busy", json(429, { error: { message: "Slow down" } }), { retry: true, released: true }],
  ["a crash", json(502, "oops"), { retry: true, released: false }],
  ["an error with status 200", json(200, { error: {} }), { retry: true, released: false }],
  [
    "an error halfway",
    stream(delta({ content: "Hi" }), { error: { code: 502, message: "Gone" } }),
    { retry: true, released: false },
  ],
  ["a reply that breaks off", stream(delta({ content: "Hi" })), { retry: true, released: false }],
  ["an empty reply", stream(stop), { retry: true, released: false }],
  ["a dropped connection", (response) => response.destroy(), { retry: true, released: false }],
])("handles %s", async (_, reaction, { retry, released }) => {
  answer = reaction;
  if (retry) await expect(run()).rejects.toThrow();
  else expect(await run()).toMatchObject({ status: "failed" });
  expect(budget.release).toHaveBeenCalledTimes(released ? 1 : 0);
  expect(budget.settle).not.toHaveBeenCalled();
});

it("uses a new budget key for every attempt, since each can be charged", async () => {
  answer = json(502, null);
  await run().catch(() => undefined);
  await run().catch(() => undefined);
  const keys = budget.reserve.mock.calls.map(([{ key }]) => key);
  expect(new Set(keys).size).toBe(2);
});

it("gives up on a model that takes too long", async () => {
  answer = () => undefined;
  await expect(run({ signal: AbortSignal.timeout(50) })).rejects.toThrow();
  expect(budget.release).not.toHaveBeenCalled();
});

it("releases the money when nothing is running at the address", async () => {
  route = { ...route, baseUrl: "http://127.0.0.1:1/v1" };
  await expect(run()).rejects.toThrow();
  answer = () => undefined;
  const { port } = server.address() as AddressInfo;
  await new Promise((resolve) => server.close(resolve));
  budget.release.mockClear();
  route = { ...route, baseUrl: `http://127.0.0.1:${port}/v1` };
  await expect(run()).rejects.toThrow("Nothing answers");
  expect(budget.release).toHaveBeenCalledOnce();
});

it("does not call the model without money, or with more text than fits", async () => {
  const called = vi.fn();
  answer = called;
  budget.reserve.mockResolvedValue({ status: "over-cap", remainingMicros: 0 });
  expect(await run()).toEqual({ status: "over-cap" });
  budget.reserve.mockResolvedValueOnce({ status: "paused" });
  expect(await run()).toEqual({ status: "paused" });
  const long: Message = { role: "user", text: "word ".repeat(10_000) };
  expect(await run({ messages: [long] })).toMatchObject({ status: "failed" });
  expect(called).not.toHaveBeenCalled();
});

it("keeps everything on this machine when a local model is set", () => {
  const env = { LOCAL_MODEL: "qwen", LOCAL_CONTEXT_TOKENS: "32000", OPENROUTER_API_KEY: "key" };
  const urls = Object.values(routesFromEnv(env)).map(({ baseUrl }) => baseUrl);
  expect(new Set(urls)).toEqual(new Set(["http://localhost:11434/v1"]));
  expect(() => routesFromEnv({ LOCAL_MODEL: "qwen" })).toThrow("LOCAL_CONTEXT_TOKENS");
  expect(() => routesFromEnv({})).toThrow("OPENROUTER_API_KEY");
});

it("never lets a hosted model's provider train on prompts", () => {
  for (const { extraBody } of Object.values(routesFromEnv({ OPENROUTER_API_KEY: "key" }))) {
    expect(extraBody).toMatchObject({ provider: { data_collection: "deny" } });
  }
});

it("tries again when credit is only held by requests in progress, but not when it is gone", async () => {
  const refuse = (message: string) => json(402, { error: { code: 402, message } });
  answer = refuse("This request would exceed your credits given your current in-flight requests.");
  await expect(run()).rejects.toThrow("in-flight");
  answer = refuse("Insufficient credits");
  expect(await run()).toMatchObject({ status: "failed" });
  // Nothing was charged either time.
  expect(budget.release).toHaveBeenCalledTimes(2);
});
