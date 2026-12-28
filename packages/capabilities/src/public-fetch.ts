import { lookup as dnsLookup, type LookupAddress } from "node:dns";
import { isIP, type LookupFunction } from "node:net";
import ipaddr from "ipaddr.js";
import { Agent, fetch } from "undici";

// Anyone can type a URL, so the crawler must not be a way into our own network. The address
// is checked as part of connecting, for every redirect. Checking before connecting is not
// enough: a hostile DNS server can answer differently the second time.

export class BlockedUrlError extends Error {
  override name = "BlockedUrlError";
}

/** The address leads into a private network, so nobody on the internet can open it. */
export class PrivateAddressError extends BlockedUrlError {
  override name = "PrivateAddressError";
}

export interface PublicPage {
  /** The final URL, after redirects. */
  url: string;
  status: number;
  contentType: string | null;
  /** The X-Robots-Tag header, which can hide a page from search engines. */
  robotsTag: string | null;
  body: Uint8Array;
}

const GLOBAL_IPV6 = ipaddr.IPv6.parseCIDR("2000::/3");
// Azure's platform endpoint has a public-looking address but is only reachable from inside.
const PLATFORM_ADDRESSES = new Set(["168.63.129.16"]);

export function isPublicAddress(address: string): boolean {
  if (!ipaddr.isValid(address)) return false;
  const ip = ipaddr.process(address); // Unwraps IPv4-mapped IPv6.
  if (ip.range() !== "unicast" || PLATFORM_ADDRESSES.has(ip.toString())) return false;
  // ipaddr.js calls unassigned IPv6 space "unicast", including forms that embed IPv4.
  return ip instanceof ipaddr.IPv4 || ip.match(GLOBAL_IPV6);
}

/** Looks up a name, and fails if it leads into a private network. */
export function guardLookup(
  lookup: typeof dnsLookup = dnsLookup,
  isAllowedAddress = isPublicAddress,
): LookupFunction {
  return (hostname, options, callback) => {
    lookup(hostname, { ...options, all: true }, (error, addresses: LookupAddress[]) => {
      if (error) return callback(error, []);
      const first = addresses[0];
      if (!first || !addresses.every(({ address }) => isAllowedAddress(address))) {
        return callback(new PrivateAddressError(`${hostname} is not a public website`), []);
      }
      if (options.all) callback(null, addresses);
      else callback(null, first.address, first.family);
    });
  };
}

export interface PublicRequest {
  /** HEAD asks only whether the page exists. */
  method?: "GET" | "HEAD";
  signal?: AbortSignal;
}
export type PublicFetch = (url: string, request?: PublicRequest) => Promise<PublicPage>;

/** Test seams. Production code uses the defaults. */
export interface PublicFetchOptions {
  isAllowedAddress?: (address: string) => boolean;
  allowedPorts?: string[];
  lookup?: typeof dnsLookup;
  maxBytes?: number;
  timeoutMs?: number;
}

const MAX_REDIRECTS = 5;

export function createPublicFetch({
  isAllowedAddress = isPublicAddress,
  allowedPorts = [""], // The URL parser drops the default port, so this means 80 and 443.
  lookup = dnsLookup,
  maxBytes = 5_000_000,
  timeoutMs = 15_000,
}: PublicFetchOptions = {}): PublicFetch {
  const dispatcher = new Agent({ connect: { lookup: guardLookup(lookup, isAllowedAddress) } });

  const assertAllowed = (url: URL): void => {
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      throw new BlockedUrlError("Only http and https URLs are allowed");
    }
    if (url.username || url.password) throw new BlockedUrlError("URLs may not contain a login");
    if (!allowedPorts.includes(url.port)) throw new BlockedUrlError("Port is not allowed");
    // Connecting to an IP address skips the DNS lookup, so check it here.
    const host = url.hostname.replace(/^\[|\]$/g, "");
    if (isIP(host) && !isAllowedAddress(host)) {
      throw new PrivateAddressError(`${host} is not a public website`);
    }
  };

  return async (input, { method = "GET", signal: stop } = {}) => {
    if (!URL.canParse(input)) throw new BlockedUrlError("Not a valid URL");
    let url = new URL(input);
    // Covers all redirects and the body.
    const timeout = AbortSignal.timeout(timeoutMs);
    const signal = stop ? AbortSignal.any([timeout, stop]) : timeout;

    for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
      assertAllowed(url);
      const response = await fetch(url, {
        dispatcher,
        method,
        redirect: "manual",
        signal,
        headers: { "user-agent": "NiloBot/0.1" },
      }).catch((error: unknown) => {
        // fetch wraps connection errors. Surface ours, so callers can tell a block from an outage.
        if (error instanceof Error && error.cause instanceof BlockedUrlError) throw error.cause;
        throw error;
      });

      const location = response.headers.get("location");
      if ([301, 302, 303, 307, 308].includes(response.status) && location !== null) {
        await response.body?.cancel();
        if (!URL.canParse(location, url.href))
          throw new BlockedUrlError("Redirected to an invalid URL");
        url = new URL(location, url);
        continue;
      }

      const chunks: Uint8Array[] = [];
      let size = 0;
      // Counts decompressed bytes, so a small compressed response cannot expand without limit.
      for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        size += chunk.byteLength;
        if (size > maxBytes) throw new Error(`Page is larger than ${maxBytes} bytes`);
        chunks.push(chunk);
      }
      return {
        url: url.href,
        status: response.status,
        contentType: response.headers.get("content-type"),
        robotsTag: response.headers.get("x-robots-tag"),
        body: Buffer.concat(chunks),
      };
    }
    throw new Error(`More than ${MAX_REDIRECTS} redirects`);
  };
}

/** Reads a public web page. The only way NiloBot may fetch a URL that a person typed. */
export const fetchPublicUrl = createPublicFetch();
