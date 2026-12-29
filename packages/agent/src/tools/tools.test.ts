import { randomUUID } from "node:crypto";
import type { PublicFetch } from "@nilobot/capabilities";
import { parseCompanyId, type Message } from "@nilobot/core";
import { companies } from "@nilobot/db";
import { createTestDatabase } from "@nilobot/db/testing";
import { expect, it, vi } from "vitest";
import { z } from "zod";
import { createToolbox, defineTool, ToolError, type ToolContext } from "./tool.js";
import { websiteTools } from "./website.js";

const context: ToolContext = {
  companyId: parseCompanyId(randomUUID()),
  idempotencyKey: "key",
  signal: new AbortController().signal,
};
const tool = (run: () => Promise<unknown>, change = {}) =>
  defineTool({
    name: "test",
    description: "Tests",
    input: z.object({ count: z.number() }),
    effect: "read",
    activity: "Testing",
    run,
    ...change,
  });
const call = (toolToCall: ReturnType<typeof tool>, args = '{"count":1}', name = "test") =>
  createToolbox([toolToCall]).call({ id: "a", name, arguments: args }, context);

it("tells the model what it did wrong instead of failing", async () => {
  const run = vi.fn();
  expect(await call(tool(run), "{}", "made_up")).toContain("no tool called made_up");
  expect(await call(tool(run), "{broken")).toContain("not valid JSON");
  expect(await call(tool(run), '{"count":"x"}')).toContain("count");
  expect(run).not.toHaveBeenCalled();
});

it("passes on expected problems, but keeps the details of unexpected ones to itself", async () => {
  const log = vi.spyOn(console, "error").mockReturnValue();
  expect(await call(tool(() => Promise.reject(new ToolError("Closed"))))).toBe("Error: Closed");
  const secret = await call(tool(() => Promise.reject(new Error("password=1"))));
  expect(secret).toBe("Error: this failed unexpectedly.");
  expect(log).toHaveBeenCalledOnce();
  log.mockRestore();
});

it("stops waiting for a slow tool, and shortens long results", async () => {
  const never = () => new Promise(() => undefined);
  expect(await call(tool(never, { timeoutMs: 20 }))).toContain("too long");
  const long = await call(tool(() => Promise.resolve("x".repeat(100_000))));
  expect(long.length).toBeLessThan(25_000);
  expect(long).toContain("cut off");
});

it("refuses tools that act outside NiloBot until there is a policy gate", () => {
  const external = tool(() => Promise.resolve(), { effect: "external" });
  expect(() => createToolbox([external])).toThrow("policy gate");
});

it("reads only the company's own website", async () => {
  const database = await createTestDatabase();
  const [company] = await database.admin
    .insert(companies)
    .values({ name: "Shop", websiteUrl: "shop.test" })
    .returning();
  const requested = new Set<string>();
  const fetchPage: PublicFetch = (url) => {
    const { host, pathname } = new URL(url);
    requested.add(host);
    const found = pathname === "/" || pathname === "/prices";
    return Promise.resolve({
      url,
      status: found ? 200 : 404,
      contentType: "text/html",
      robotsTag: null,
      body: Buffer.from(
        `<title>${pathname}</title><p>We are at ${pathname}</p><a href="/prices">Prices</a>`,
      ),
    });
  };
  const toolbox = createToolbox(websiteTools(database.db, { fetchPage }));
  const use = (name: string, input: unknown) =>
    toolbox.call(
      { id: "a", name, arguments: JSON.stringify(input) },
      { ...context, companyId: company!.id },
    );

  const overview = await use("read_website", {});
  expect(overview).toContain("We are at /prices");
  expect(await use("read_website_page", { path: "/prices" })).toContain("We are at /prices");
  expect(await use("read_website_page", { path: "/" })).toContain('"title":"/"');
  expect(await use("read_website_page", { path: "/gone" })).toContain("could not be read");
  for (const path of ["//evil.test/", "/\\evil.test/", "https://evil.test/", "/\t/evil.test/"]) {
    expect(await use("read_website_page", { path })).toMatch(/^Error/);
  }
  expect([...requested]).toEqual(["shop.test"]);

  const [offline] = await database.admin.insert(companies).values({ name: "Offline" }).returning();
  const nothing = await toolbox.call(
    { id: "a", name: "read_website", arguments: "{}" },
    { ...context, companyId: offline!.id },
  );
  expect(nothing).toContain("do not know of a website");
  await database.close();
});

const NOTE = "One idea is waiting for you.";
const using = (id: string, name = "test"): Message => ({
  role: "assistant",
  text: "",
  toolCalls: [{ id, name, arguments: "{}" }],
});
const answered = (callId: string, text = "Saved"): Message => ({ role: "tool", callId, text });

it("tells the owner what a tool did only when it worked, whatever the model says", () => {
  const toolbox = createToolbox([tool(() => Promise.resolve(), { tellOwner: NOTE })]);
  const user: Message = { role: "user", text: "Look around" };
  const worked = [user, using("a"), answered("a")];
  const failed = [user, using("a"), answered("a", "Error: known")];

  expect(toolbox.announce("All good.", worked)).toBe(`All good.\n\n${NOTE}`);
  expect(toolbox.announce(`All good. ${NOTE}`, worked)).toBe(`All good.\n\n${NOTE}`);
  expect(toolbox.announce(`All good. ${NOTE}`, failed)).toBe("All good.");
  expect(toolbox.announce(`All good. ${NOTE}`, [user])).toBe("All good.");
  // Said before, so not again. The same call ID can come back in a later piece of work.
  const later = [...worked, { role: "assistant", text: NOTE, toolCalls: [] } as Message, user];
  expect(toolbox.announce("Hello.", later)).toBe("Hello.");
});
