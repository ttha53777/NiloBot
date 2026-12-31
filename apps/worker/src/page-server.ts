// The page where the owner answers ideas, on this computer only and without signing in. It replaces
// `pnpm ideas` and `pnpm repeating` while there is no real web app.
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import type { AnsweredIdea, Idea, Ideas, RepeatingEntry, RepeatingWork } from "@nilobot/agent";
import type { CompanyId } from "@nilobot/core";
import { sendError, sendJson } from "@nilobot/core/private-server";
import type { Gate, PauseSwitch } from "@nilobot/policy";

export interface PageState {
  company: string;
  isPaused: boolean;
  /** One at a time. The rest is only a number, so the owner is never faced with a pile. */
  idea: Idea | null;
  more: number;
  repeating: RepeatingEntry[];
  answered: AnsweredIdea[];
}

export interface PageOptions {
  /** 0 picks a free one. */
  port: number;
  company: { id: CompanyId; name: string };
  ideas: Ideas;
  repeating: RepeatingWork;
  gate: Gate;
  pauseSwitch: PauseSwitch;
}

export interface Page {
  url: string;
  stop(): Promise<void>;
}

const HOST = "127.0.0.1";
const FOLDER = new URL("../page/", import.meta.url);
/** Nothing outside this list is served. */
const FILES: Record<string, { name: string; type: string }> = {
  "/": { name: "index.html", type: "text/html" },
  "/page.css": { name: "page.css", type: "text/css" },
  "/page.js": { name: "page.js", type: "text/javascript" },
};
const HEADERS = {
  // The page shows text that strangers wrote, so nothing in it may load or run.
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};
const ACTION = /^\/api\/(ideas|repeating)\/([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\/(\w+)$/;

export async function startPage(options: PageOptions): Promise<Page> {
  const { company, ideas, repeating, gate, pauseSwitch } = options;
  /** The names of this computer. Set once the port is known. */
  let hosts: string[] = [];

  const server = createServer((request, response) => {
    for (const [name, value] of Object.entries(HEADERS)) response.setHeader(name, value);
    handle(request, response).catch((error: unknown) => {
      console.error(`${request.method} ${request.url} failed:`, error);
      if (response.headersSent) response.destroy();
      else sendError(response, 500, "This failed unexpectedly");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, HOST, resolve);
  });
  const { port } = server.address() as AddressInfo;
  hosts = [`${HOST}:${port}`, `localhost:${port}`];

  async function handle(request: IncomingMessage, response: ServerResponse): Promise<void> {
    // Any website can make the owner's browser call this address. It cannot fake these two.
    const { host = "", origin } = request.headers;
    if (!hosts.includes(host)) return sendError(response, 403, "Wrong address");
    const path = request.url ?? "/";
    if (request.method === "POST") {
      if (origin !== `http://${host}`) {
        return sendError(response, 403, "Only this page may do that");
      }
      const result = await act(path);
      return result ? sendJson(response, 200, result) : sendError(response, 404, "Not found");
    }
    if (request.method !== "GET") return sendError(response, 405, "Use GET or POST");
    if (path === "/api/state") return sendJson(response, 200, await state());
    const file = Object.hasOwn(FILES, path) ? FILES[path] : undefined;
    if (!file) return sendError(response, 404, "Not found");
    const content = await readFile(new URL(file.name, FOLDER));
    response.writeHead(200, { "content-type": `${file.type}; charset=utf-8` }).end(content);
  }

  async function state(): Promise<PageState> {
    const [isPaused, idea, past, work, answered] = await Promise.all([
      pauseSwitch.isPaused(company.id),
      ideas.next(company.id, "proposed"),
      ideas.past(company.id),
      repeating.list(company.id),
      ideas.answered(company.id),
    ]);
    const waiting = past.filter(({ status }) => status === "proposed").length;
    return {
      company: company.name,
      isPaused,
      idea,
      more: Math.max(0, waiting - 1),
      repeating: work,
      answered,
    };
  }

  /** Null for anything that is not a known action. */
  async function act(path: string): Promise<object | null> {
    if (path === "/api/pause") {
      await pauseSwitch.pause(company.id);
      return { isPaused: true };
    }
    if (path === "/api/resume") {
      await pauseSwitch.resume(company.id);
      return { isPaused: false };
    }
    const [, what, id = "", action] = ACTION.exec(path) ?? [];
    switch (`${what}/${action}`) {
      case "ideas/yes":
        return gate.carryOut(company.id, id);
      case "ideas/no":
        await gate.decline(company.id, id);
        return { status: "declined" };
      case "repeating/pause":
        await repeating.pause(company.id, id);
        return { status: "paused" };
      case "repeating/resume":
        await repeating.resume(company.id, id);
        return { status: "active" };
      default:
        return null;
    }
  }

  return {
    url: `http://${HOST}:${port}/`,
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
