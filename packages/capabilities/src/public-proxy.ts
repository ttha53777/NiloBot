// The researcher's only way to the internet (ADR-0012): a small web proxy that connects to public
// websites and to nothing on this computer or its network.
import {
  createServer,
  request as httpRequest,
  type IncomingHttpHeaders,
  type IncomingMessage,
} from "node:http";
import { connect, isIP, type Socket } from "node:net";
import { guardLookup, isPublicAddress } from "./public-fetch.js";

/** For the connection to a website that has stopped talking. */
const IDLE_MS = 2 * 60_000;
const lookup = guardLookup();

/** The address is checked again while connecting, because a name can lead anywhere. */
const isAllowed = (host: string) => isIP(host) === 0 || isPublicAddress(host);

/** Splits "example.com:443" or "[2606:4700::1]:443". Null for anything else. */
function parseTarget(target = ""): { host: string; port: number } | null {
  const match = /^(?:\[([\da-fA-F:.]+)\]|([^:[\]/@\s]+)):(\d{1,5})$/.exec(target);
  const host = match?.[1] ?? match?.[2];
  return host ? { host, port: Number(match?.[3]) } : null;
}

export async function startPublicProxy({ port }: { port: number }): Promise<{
  stop(): Promise<void>;
}> {
  const open = new Set<Socket>();
  const server = createServer((request, response) => {
    // Plain http. The client sends the whole address.
    const refuse = (status: number) => {
      if (!response.headersSent) response.writeHead(status);
      response.end();
    };
    const url = URL.canParse(request.url ?? "") ? new URL(request.url!) : null;
    const host = url?.hostname.replace(/^\[|\]$/g, "") ?? "";
    if (url?.protocol !== "http:" || url.port || !isAllowed(host)) return refuse(403);
    const upstream = httpRequest(
      {
        host,
        port: 80,
        method: request.method,
        path: `${url.pathname}${url.search}`,
        headers: forwarded(request, url.host),
        lookup,
        timeout: IDLE_MS,
      },
      (answer) => {
        response.writeHead(answer.statusCode ?? 502, answer.headers);
        answer.pipe(response);
        answer.on("error", () => response.destroy());
      },
    );
    upstream.on("timeout", () => upstream.destroy());
    upstream.on("error", () => refuse(502));
    response.on("close", () => upstream.destroy());
    request.pipe(upstream);
  });

  // Everything else, such as https: the client talks to the website through us, encrypted.
  server.on("connect", (request, client: Socket, head: Buffer) => {
    const target = parseTarget(request.url);
    client.on("error", () => client.destroy());
    if (!target || ![80, 443].includes(target.port) || !isAllowed(target.host)) {
      return void client.end("HTTP/1.1 403 Forbidden\r\n\r\n");
    }
    const website = connect({ ...target, lookup });
    open.add(client);
    client.on("close", () => {
      open.delete(client);
      website.destroy();
    });
    website.setTimeout(IDLE_MS, () => website.destroy());
    website.on("connect", () => {
      client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
      website.write(head);
      website.pipe(client);
      client.pipe(website);
    });
    website.on("error", () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
    website.on("close", () => client.destroy());
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });
  return {
    stop: () =>
      new Promise((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
        for (const client of open) client.destroy();
      }),
  };
}

/** What the website gets, without the parts that are only meant for a proxy. */
function forwarded(request: IncomingMessage, host: string) {
  const headers: IncomingHttpHeaders = { ...request.headers, host };
  delete headers["proxy-authorization"];
  delete headers["proxy-connection"];
  return headers;
}
