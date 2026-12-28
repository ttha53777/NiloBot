import type { lookup as dnsLookup } from "node:dns";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { gzipSync } from "node:zlib";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  BlockedUrlError,
  createPublicFetch,
  fetchPublicUrl,
  isPublicAddress,
  type PublicFetchOptions,
} from "./public-fetch.js";

describe("isPublicAddress", () => {
  it.each(["8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"])("allows %s", (address) => {
    expect(isPublicAddress(address)).toBe(true);
  });

  it.each([
    "127.0.0.1",
    "0.0.0.0",
    "10.1.1.1",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254", // Cloud credentials endpoint.
    "168.63.129.16",
    "100.64.0.1",
    "198.18.0.1",
    "224.0.0.1",
    "255.255.255.255",
    "::1",
    "::",
    "::ffff:10.0.0.1",
    "::7f00:1", // 127.0.0.1 in a deprecated IPv6 form.
    "64:ff9b::7f00:1",
    "2002:7f00:1::",
    "fc00::1",
    "fe80::1",
    "fec0::1",
    "not-an-ip",
  ])("blocks %s", (address) => {
    expect(isPublicAddress(address)).toBe(false);
  });
});

describe("fetching", () => {
  let server: Server;
  let port: string;
  let requests: string[];

  beforeAll(async () => {
    server = createServer((request, response) => {
      requests.push(request.url ?? "");
      if (request.url === "/loop") return response.writeHead(302, { location: "/loop" }).end();
      if (request.url === "/relative") return response.writeHead(301, { location: "/ok" }).end();
      if (request.url === "/slow") return; // Never answers.
      if (request.url?.startsWith("/to?")) {
        const location = decodeURIComponent(request.url.slice("/to?".length));
        return response.writeHead(302, { location }).end();
      }
      if (request.url === "/bomb") {
        return response
          .writeHead(200, { "content-encoding": "gzip" })
          .end(gzipSync(Buffer.alloc(1_000_000)));
      }
      response.writeHead(200, { "content-type": "text/html" }).end("<h1>Hi</h1>");
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = String((server.address() as AddressInfo).port);
  });
  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });
  beforeEach(() => {
    requests = [];
  });

  const resolvesTo = (...addresses: string[]) =>
    ((_host: string, _options: unknown, callback: (...args: unknown[]) => void) =>
      callback(
        null,
        addresses.map((address) => ({ address, family: 4 })),
      )) as typeof dnsLookup;

  // The test server is on loopback, so positive tests allow exactly that address.
  const local = (options: PublicFetchOptions = {}) =>
    createPublicFetch({
      allowedPorts: [port],
      lookup: resolvesTo("127.0.0.1"),
      isAllowedAddress: (address) => address === "127.0.0.1",
      ...options,
    });

  it("returns the page and follows redirects", async () => {
    const page = await local()(`http://site.test:${port}/relative`);
    expect(page).toMatchObject({
      url: `http://site.test:${port}/ok`,
      status: 200,
      contentType: "text/html",
    });
    expect(Buffer.from(page.body).toString()).toBe("<h1>Hi</h1>");
  });

  it("does not connect when a name resolves to a private address", async () => {
    const guarded = createPublicFetch({
      allowedPorts: [port],
      lookup: resolvesTo("8.8.8.8", "127.0.0.1"),
    });
    await expect(guarded(`http://rebind.test:${port}/`)).rejects.toThrow(BlockedUrlError);
    expect(requests).toEqual([]);
  });

  it.each(["http://10.0.0.1/", "http://169.254.169.254/latest", "file:///etc/passwd"])(
    "does not follow a redirect to %s",
    async (target) => {
      const url = `http://site.test:${port}/to?${encodeURIComponent(target)}`;
      await expect(local({ allowedPorts: [port, ""] })(url)).rejects.toThrow(BlockedUrlError);
    },
  );

  it.each([
    "http://localhost/",
    "http://127.0.0.1/",
    "http://2130706433/", // 127.0.0.1 as one number.
    "http://0x7f.1/",
    "http://[::1]/",
    "http://[::ffff:127.0.0.1]/",
    "http://example.com:5432/",
    "http://user:secret@example.com/",
    "ftp://example.com/",
    "nonsense",
  ])("blocks %s", async (url) => {
    await expect(fetchPublicUrl(url)).rejects.toThrow(BlockedUrlError);
  });

  it("limits redirects, decompressed size and time", async () => {
    await expect(local()(`http://site.test:${port}/loop`)).rejects.toThrow("redirects");
    await expect(local({ maxBytes: 1000 })(`http://site.test:${port}/bomb`)).rejects.toThrow(
      "larger than",
    );
    await expect(local({ timeoutMs: 100 })(`http://site.test:${port}/slow`)).rejects.toThrow(
      /timeout/i,
    );
  });
});
