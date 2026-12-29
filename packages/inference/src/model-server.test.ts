import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { CompanyId } from "@nilobot/core";
import type { Budget } from "@nilobot/policy";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { startModelServer, type ModelServer } from "./index.js";

const COMPANY = "00000000-0000-4000-8000-00000000000a" as CompanyId;
const KEY = "k".repeat(32);
const PORT = 18_650;
const reserve = vi.fn<Budget["reserve"]>();
let upstream: Server;
let server: ModelServer;
let run: string | null;

beforeEach(async () => {
  reserve.mockReset().mockResolvedValue({ status: "reserved" });
  upstream = createServer((_, response) => {
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ choices: [], usage: { cost: 0.001 } }));
  });
  await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const { port } = upstream.address() as AddressInfo;
  server = await startModelServer({
    budget: {
      reserve,
      settle: () => Promise.resolve(),
      release: () => Promise.resolve(),
      spentOn: () => Promise.resolve(0),
    },
    routeFor: () =>
      Promise.resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        model: "m",
        contextTokens: 100_000,
        maxPrice: { input: 1, output: 1 },
      }),
    runFor: () => Promise.resolve(run),
    clients: [{ companyId: COMPANY, key: KEY }],
    port: PORT,
  });
});
afterEach(async () => {
  await server.stop();
  await new Promise((resolve) => upstream.close(resolve));
});
const ask = () =>
  // Our own server, on this computer.
  // eslint-disable-next-line no-restricted-globals
  fetch(`http://127.0.0.1:${PORT}/v1/chat/completions`, {
    method: "POST",
    headers: { authorization: `Bearer ${KEY}` },
    body: JSON.stringify({ messages: [{ role: "user", content: "Hi" }] }),
  });

it("charges a request to the run it is for, or to none when that is unclear", async () => {
  for (run of ["run-1", null]) {
    expect((await ask()).status).toBe(200);
    expect(reserve.mock.lastCall![0]).toMatchObject({ companyId: COMPANY, runId: run });
  }
});
