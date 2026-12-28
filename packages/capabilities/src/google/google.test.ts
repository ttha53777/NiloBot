import { createHash } from "node:crypto";
import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { CompanyId } from "@nilobot/core";
import { afterAll, beforeAll, beforeEach, expect, test } from "vitest";
import type { Connections } from "../connections/connections.js";
import { callMcpTool, McpError } from "../mcp.js";
import { createGmail } from "./gmail.js";
import { createGoogleOAuth, GMAIL_READ, ReconnectError } from "./oauth.js";

interface Received {
  path: string;
  body: string;
  headers: IncomingHttpHeaders;
}
interface Reply {
  status?: number;
  type?: string;
  headers?: Record<string, string>;
  body: unknown;
}

// Stands in for Google.
let server: Server;
let address: string;
let received: Received[];
let reply: (request: Received) => Reply;

beforeAll(async () => {
  server = createServer((request, response) => {
    let body = "";
    request.on("data", (chunk: Buffer) => (body += chunk.toString()));
    request.on("end", () => {
      const seen = { path: request.url ?? "", body, headers: request.headers };
      received.push(seen);
      const { status = 200, type = "application/json", headers = {}, body: out } = reply(seen);
      response.writeHead(status, { "content-type": type, ...headers });
      response.end(typeof out === "string" ? out : JSON.stringify(out));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  address = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => void server.close());
beforeEach(() => {
  received = [];
});

const oauth = () => createGoogleOAuth({ id: "client", secret: "shh" }, address);
const idToken = ["", Buffer.from('{"email":"Owner@Gmail.com"}').toString("base64url"), ""].join(
  ".",
);
const granted = (scope: string) => ({ refresh_token: "refresh", scope, id_token: idToken });
const HERE = "http://127.0.0.1:1234/connected";

function answerTo(url: string, values: Record<string, string> = {}) {
  const state = new URL(url).searchParams.get("state") ?? "";
  return new URL(`${HERE}?${new URLSearchParams({ state, code: "code", ...values }).toString()}`);
}

test("signing in asks for reading only and proves it is the same program", async () => {
  reply = () => ({ body: granted(`openid email ${GMAIL_READ}`) });
  const signIn = oauth().startSignIn(HERE);
  const asked = new URL(signIn.url).searchParams;
  expect(asked.get("scope")).toBe(`openid email ${GMAIL_READ}`);

  expect(await signIn.finish(answerTo(signIn.url))).toEqual({
    account: "owner@gmail.com",
    refreshToken: "refresh",
  });
  const sent = new URLSearchParams(received[0]?.body);
  const verifier = sent.get("code_verifier") ?? "";
  expect(createHash("sha256").update(verifier).digest("base64url")).toBe(
    asked.get("code_challenge"),
  );
});

test("an answer meant for another sign-in, or a refusal, is not used", async () => {
  const signIn = oauth().startSignIn(HERE);
  await expect(signIn.finish(answerTo(signIn.url, { state: "other" }))).rejects.toThrow("not for");
  const refusal = answerTo(signIn.url, { error: "access_denied" });
  refusal.searchParams.delete("code");
  await expect(signIn.finish(refusal)).rejects.toThrow("access_denied");
  expect(received).toEqual([]);
});

test.each([
  ["too little", "openid email", "tick the box"],
  [
    "too much",
    `openid email ${GMAIL_READ} https://www.googleapis.com/auth/gmail.send`,
    "more access",
  ],
])("%s access is given back", async (_, scope, message) => {
  reply = () => ({ body: granted(scope) });
  const signIn = oauth().startSignIn(HERE);
  await expect(signIn.finish(answerTo(signIn.url))).rejects.toThrow(message);
  expect(received.map((r) => r.path)).toEqual(["/token", "/revoke"]);
});

test("a permission that was taken back asks to connect again", async () => {
  reply = () => ({ status: 400, body: { error: "invalid_grant" } });
  await expect(oauth().refresh("old")).rejects.toThrow(ReconnectError);
  reply = () => ({ status: 503, body: "busy" });
  await expect(oauth().refresh("old")).rejects.not.toThrow(ReconnectError);
});

test("disconnecting twice is fine, but a failure is reported", async () => {
  reply = () => ({ status: 400, body: { error: "invalid_token" } });
  await oauth().revoke("refresh");
  reply = () => ({ status: 503, body: "busy" });
  await expect(oauth().revoke("refresh")).rejects.toThrow("503");
});

const connection = { companyId: "c" as CompanyId, app: "gmail" as const, account: "a@b.c" };

/** Signed in, with Gmail answering from `gmailReply`. */
function openGmail(gmailReply: (request: Received) => Reply) {
  const login = { secret: "refresh" as string | null, lasts: 3600 };
  const connections = { secret: () => Promise.resolve(login.secret) } as unknown as Connections;
  reply = (request) =>
    request.path === "/token"
      ? { body: { access_token: "access", expires_in: login.lasts } }
      : gmailReply(request);
  return { login, gmail: createGmail({ connections, google: oauth(), api: address }) };
}
const base64 = (text: string) => Buffer.from(text).toString("base64url");

test("searching returns who, what and when", async () => {
  const { gmail } = openGmail(({ path }) =>
    path.startsWith("/users/me/threads?")
      ? { body: { threads: [{ id: "t1" }, { id: "t2" }] } }
      : {
          body: {
            messages: [
              {
                id: "m",
                internalDate: "1767225600000",
                labelIds: ["UNREAD"],
                snippet: "It&#39;s late",
                payload: { headers: [{ name: "from", value: "Ada <ada@x.com>" }] },
              },
            ],
          },
        },
  );
  const found = await gmail.search(connection, "in:inbox", { limit: 5 });
  expect(found.map(({ id }) => id)).toEqual(["t1", "t2"]);
  expect(found[0]).toEqual({
    id: "t1",
    viewUrl: "https://mail.google.com/mail/?authuser=a%40b.c#all/t1",
    messages: [
      {
        id: "m",
        sender: "Ada <ada@x.com>",
        to: "",
        subject: "",
        snippet: "It's late",
        date: "2026-01-01T00:00:00.000Z",
        labelIds: ["UNREAD"],
      },
    ],
  });
  expect(received[1]?.path).toBe("/users/me/threads?q=in%3Ainbox&maxResults=5");
  expect(received[1]?.headers.authorization).toBe("Bearer access");
  expect(received[2]?.path).toContain("format=metadata");
});

test("searching reuses the access until it runs out", async () => {
  const { gmail, login } = openGmail(() => ({ body: { resultSizeEstimate: 0 } }));
  const paths = () => received.splice(0).map((r) => r.path.split("?")[0]);
  const search = "/users/me/threads";

  expect(await gmail.search(connection, "x")).toEqual([]);
  await gmail.search(connection, "x");
  expect(paths()).toEqual(["/token", search, search]);

  login.secret = "connected again";
  login.lasts = 30;
  await gmail.search(connection, "x");
  await gmail.search(connection, "x");
  expect(paths()).toEqual(["/token", search, "/token", search]);

  login.secret = null;
  await expect(gmail.search(connection, "x")).rejects.toThrow(ReconnectError);
});

test("reading gives the full text and names the attachments", async () => {
  const html = "<style>p{}</style><p>Hi\n Bo,</p><div>Total: <b>5&nbsp;€</b><br>Thanks</div>";
  const { gmail } = openGmail(() => ({
    body: {
      messages: [
        {
          id: "m1",
          payload: {
            mimeType: "multipart/mixed",
            parts: [
              {
                mimeType: "multipart/alternative",
                parts: [
                  { mimeType: "text/plain", body: { data: base64("Open the HTML version") } },
                  { mimeType: "text/html", body: { data: base64(html) } },
                ],
              },
              { mimeType: "application/pdf", filename: "invoice.pdf", body: { size: 9 } },
              { mimeType: "text/html", filename: "page.html", body: { data: base64("no") } },
            ],
          },
        },
        { id: "m2", payload: { mimeType: "text/plain", body: { data: base64("Plain é\n") } } },
      ],
    },
  }));
  const { messages } = await gmail.read(connection, "t1");
  expect(messages.map(({ text }) => text)).toEqual(["Hi Bo,\nTotal: 5 €\nThanks", "Plain é"]);
  expect(messages[0]?.attachments).toEqual([
    { filename: "invoice.pdf", mimeType: "application/pdf", size: 9 },
    { filename: "page.html", mimeType: "text/html", size: 0 },
  ]);
  received = [];
  await expect(gmail.read(connection, "../profile")).rejects.toThrow("Not a conversation");
  expect(received).toEqual([]);
});

test("Gmail being busy is waited out, but other failures are not", async () => {
  const refuse = (reason: string) => ({
    status: 403,
    headers: { "retry-after": "0.01" },
    body: { error: { message: reason, errors: [{ reason }] } },
  });
  let busy = 2;
  const { gmail } = openGmail(() =>
    busy-- > 0 ? refuse("userRateLimitExceeded") : { body: { messages: [] } },
  );
  expect((await gmail.read(connection, "t")).messages).toEqual([]);
  expect(received).toHaveLength(4);

  for (const reason of ["dailyLimitExceeded", "insufficientPermissions"]) {
    received = [];
    const { gmail } = openGmail(() => refuse(reason));
    await expect(gmail.read(connection, "t")).rejects.toMatchObject({ message: reason });
    expect(received).toHaveLength(2);
  }

  const redirected = openGmail(() => ({ status: 307, headers: { location: "/else" }, body: "" }));
  received = [];
  await expect(redirected.gmail.read(connection, "t")).rejects.toThrow();
  expect(received).toHaveLength(2);
});

const call = () =>
  callMcpTool({
    server: address,
    accessToken: "access",
    tool: "t",
    input: {},
    signal: AbortSignal.timeout(5000),
  });

test("an MCP answer can be an event stream, and can be text", async () => {
  reply = () => ({
    type: "text/event-stream",
    body:
      'event: message\ndata: {"jsonrpc":"2.0","method":"notifications/progress"}\n\n' +
      'data: {"jsonrpc":"2.0","id":1,\ndata: "result":{"content":[{"type":"text","text":"hi"}]}}\n\n',
  });
  expect(await call()).toBe("hi");
  reply = () => ({ body: { id: 1, result: { content: [{ type: "text", text: "{}" }] } } });
  expect(await call()).toEqual({});
});

test("MCP failures are errors, and the token never follows a redirect", async () => {
  reply = () => ({
    body: { id: 1, result: { isError: true, content: [{ type: "text", text: "no" }] } },
  });
  await expect(call()).rejects.toThrow(new McpError("no"));
  reply = () => ({ status: 403, body: { id: 1, error: { message: "not allowed" } } });
  await expect(call()).rejects.toMatchObject({ status: 403, message: "not allowed" });
  reply = () => ({ status: 307, headers: { location: `${address}/elsewhere` }, body: "" });
  received = [];
  await expect(call()).rejects.toThrow();
  expect(received).toHaveLength(1);
});
