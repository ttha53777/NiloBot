import { setTimeout as delay } from "node:timers/promises";
import robotsParser from "robots-parser";
import { BlockedUrlError, fetchPublicUrl, type PublicPage } from "./public-fetch.js";
import { readPage, type PageLink, type SitePage } from "./read-page.js";

export type { SitePage } from "./read-page.js";

/** The site could not be read at all. The message is safe to show to the owner. */
export class CrawlError extends Error {
  override name = "CrawlError";
}

/** A reason we did not see the whole site. */
export type CrawlLimit =
  /** There were more pages than we read. */
  | "page-limit"
  | "time-limit"
  /** The site asks crawlers to pause between pages, so time ran out. */
  | "crawl-delay"
  /** robots.txt asks us not to read some pages. */
  | "robots"
  /** Some pages turned us away. */
  | "refused"
  /** Some pages did not load for us. */
  | "unreachable"
  /** Some pages show their content only after scripts run. */
  | "needs-browser";

export interface SiteCrawl {
  /** The homepage, after redirects. */
  siteUrl: string;
  /** Pages we read, homepage first. Empty if robots.txt does not allow us in. */
  pages: SitePage[];
  /** Linked pages that are missing (404, 410) or failed twice (5xx). */
  broken: { url: string; status: number; linkedFrom: string[] }[];
  /** False when the plain http address works and does not lead to https. */
  redirectsToHttps: boolean;
  /** robots.txt keeps Google away from the homepage. */
  hiddenFromGoogle: boolean;
  limits: CrawlLimit[];
}

export interface CrawlOptions {
  /** Includes missing and failing pages. */
  maxPages?: number;
  maxMs?: number;
  fetchPage?: (url: string) => Promise<PublicPage>;
}

const CONCURRENCY = 3;
const MAX_CRAWL_DELAY_SECONDS = 10;
const FILE = /\.(?!html?$|php$|aspx?$|jsp$)[a-z0-9]{2,5}$/i;
// Links like these can change something on a badly built site, even though we only read.
const ACTION =
  /add[-_]to[-_]cart|[?&]action=|[/?&=](log-?out|sign-?out|unsubscribe|delete|remove)([/?&=]|$)/i;

// Every shop and login system has these, and they say nothing about the business.
const UTILITY = /\/(cart|basket|checkout|my-account|account|log-?in|sign-?in|wp-login\.php)(\/|$)/i;
// Added by ads and newsletters. Following them would count as a click and repeat pages.
const TRACKING = /^(utm_.*|gad_.*|gclid|gbraid|wbraid|fbclid|msclkid|mc_[ce]id)$/i;

function withoutTracking(address: string): string {
  const url = new URL(address);
  const names = [...url.searchParams.keys()].filter((name) => TRACKING.test(name));
  for (const name of names) url.searchParams.delete(name);
  return url.href;
}

const siteOf = (url: string) => new URL(url).host.replace(/^www\./, "");
/** Treats /about, /about/ and /about/index.html as one page. */
const pageKey = (url: string) => {
  const { pathname, search } = new URL(url);
  return pathname.replace(/\/(index\.(html?|php))?$/i, "") + search;
};
const isHtml = (page: PublicPage) =>
  /^(text\/html|application\/xhtml)/i.test(page.contentType ?? "");

interface Robots {
  allows(url: string): boolean;
  hidesFromGoogle(url: string): boolean;
  delaySeconds: number;
}

/** Reads the public pages of one website, politely and within limits. */
export async function crawlSite(
  address: string,
  { maxPages = 30, maxMs = 300_000, fetchPage = fetchPublicUrl }: CrawlOptions = {},
): Promise<SiteCrawl> {
  const deadline = Date.now() + maxMs;
  const typed = parseAddress(address);
  const { url: siteUrl, home, robots } = await openHomepage(typed, fetchPage);
  const hiddenFromGoogle = robots.hidesFromGoogle(siteUrl);
  const limits = new Set<CrawlLimit>();
  if (!home) {
    return {
      siteUrl,
      pages: [],
      broken: [],
      redirectsToHttps: true, // Unknown, because we were asked not to look.
      hiddenFromGoogle,
      limits: ["robots"],
    };
  }

  const homepage = readPage(home);
  const pages = new Map([[pageKey(siteUrl), homepage]]);
  const failed = new Map<string, { url: string; status: number }>();
  const seen = new Set(pages.keys());
  const queue: string[] = [];
  const enqueue = (links: PageLink[]) => {
    for (const link of links) {
      const url = withoutTracking(link.url);
      if (siteOf(url) !== siteOf(siteUrl) || seen.has(pageKey(url))) continue;
      const { pathname } = new URL(url);
      if (!link.follow || FILE.test(pathname) || UTILITY.test(pathname) || ACTION.test(url)) {
        continue;
      }
      seen.add(pageKey(url));
      if (robots.allows(url)) queue.push(url);
      else limits.add("robots");
    }
  };

  const visit = async (url: string) => {
    let page: PublicPage;
    try {
      page = await fetchPage(url);
      if (page.status >= 500) page = await fetchPage(url); // It may have been a blip.
    } catch (error) {
      if (!(error instanceof BlockedUrlError)) limits.add("unreachable");
      return;
    }
    if (page.status === 404 || page.status === 410 || page.status >= 500) {
      failed.set(pageKey(url), { url, status: page.status });
    } else if (page.status >= 400) {
      limits.add("refused");
      if (page.status === 429) queue.length = 0; // We were asked to slow down, so stop.
    } else if (page.status === 200 && isHtml(page) && siteOf(page.url) === siteOf(siteUrl)) {
      const key = pageKey(page.url);
      if (pages.has(key) || !robots.allows(page.url)) return;
      seen.add(key);
      const content = readPage(page);
      pages.set(key, content);
      enqueue(content.links);
    }
  };

  // If someone gave us a particular page, read it right after the homepage.
  const typedPage = new URL(typed.pathname + typed.search, siteUrl).href;
  enqueue([{ url: typedPage, follow: true }, ...homepage.links]);
  const batchSize = robots.delaySeconds > 0 ? 1 : CONCURRENCY;
  let visited = 1;
  while (queue.length > 0) {
    if (visited >= maxPages) {
      limits.add("page-limit");
      break;
    }
    if (Date.now() + robots.delaySeconds * 1000 >= deadline) {
      limits.add(robots.delaySeconds > 0 ? "crawl-delay" : "time-limit");
      break;
    }
    if (robots.delaySeconds > 0) await delay(robots.delaySeconds * 1000);
    const batch = queue.splice(0, Math.min(batchSize, maxPages - visited));
    visited += batch.length;
    await Promise.all(batch.map(visit));
  }

  const read = [...pages.values()];
  if (read.some((page) => page.needsBrowser)) limits.add("needs-browser");
  const broken = [...failed].map(([key, failure]) => ({
    ...failure,
    linkedFrom: read
      .filter(({ links }) =>
        links.some(
          ({ url }) => siteOf(url) === siteOf(siteUrl) && pageKey(withoutTracking(url)) === key,
        ),
      )
      .map((page) => page.url),
  }));
  return {
    siteUrl,
    pages: read,
    broken,
    redirectsToHttps: await redirectsToHttps(siteUrl, fetchPage),
    hiddenFromGoogle,
    limits: [...limits],
  };
}

/** The same for every way of writing a site's address, such as "example.com". */
export function siteName(address: string): string {
  return siteOf(parseAddress(address).href);
}

function parseAddress(address: string): URL {
  const trimmed = address.trim();
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  if (!URL.canParse(withScheme) || !/^https?:/i.test(withScheme)) {
    throw new CrawlError("That does not look like a website address.");
  }
  return new URL(withScheme);
}

/** Tries https first, whatever was typed. `home` is null if robots.txt does not allow us in. */
async function openHomepage(
  typed: URL,
  fetchPage: (url: string) => Promise<PublicPage>,
): Promise<{ url: string; home: PublicPage | null; robots: Robots }> {
  let problem = "The website did not respond.";
  // https gets a second chance, so a blip does not make a secure site look insecure.
  for (const scheme of ["https:", "https:", "http:"]) {
    const start = new URL("/", typed);
    start.protocol = scheme;
    try {
      let robots = await readRobots(start.href, fetchPage);
      if (!robots.allows(start.href)) return { url: start.href, home: null, robots };
      let home = await fetchPage(start.href);
      if (scheme === "https:" && home.url.startsWith("http:")) {
        // A careless redirect can drop to http on a site that does support https.
        const secure = await fetchPage(home.url.replace(/^http:/, "https:")).catch(() => home);
        if (secure.status === 200 && secure.url.startsWith("https:")) home = secure;
      }
      if (home.status !== 200) {
        problem = `The website answered with an error (${home.status}).`;
        continue;
      }
      if (!isHtml(home)) throw new CrawlError("That address is not a web page.");
      if (new URL(home.url).origin !== start.origin) {
        robots = await readRobots(home.url, fetchPage);
      }
      return { url: home.url, home: robots.allows(home.url) ? home : null, robots };
    } catch (error) {
      if (error instanceof CrawlError) throw error;
      if (error instanceof BlockedUrlError) {
        throw new CrawlError("That address is not a public website.", { cause: error });
      }
      // Connection trouble. The next attempt may work.
    }
  }
  throw new CrawlError(problem);
}

async function readRobots(
  siteUrl: string,
  fetchPage: (url: string) => Promise<PublicPage>,
): Promise<Robots> {
  const url = new URL("/robots.txt", siteUrl).href;
  const file = await fetchPage(url);
  // RFC 9309: a missing file allows everything, and a failing server allows nothing.
  if (file.status >= 500) {
    throw new CrawlError("The website is having server problems right now. Try again later.");
  }
  const rules = robotsParser(url, file.status === 200 ? Buffer.from(file.body).toString() : "");
  const allowed = (page: string, crawler: string) => {
    // The parser ignores other hosts, but these rules also cover the site with or without www.
    const { pathname, search } = new URL(page);
    return rules.isAllowed(new URL(pathname + search, url).href, crawler) !== false;
  };
  return {
    allows: (page) => allowed(page, "NiloBot"),
    hidesFromGoogle: (page) => !allowed(page, "Googlebot"),
    delaySeconds: Math.min(rules.getCrawlDelay("NiloBot") ?? 0, MAX_CRAWL_DELAY_SECONDS),
  };
}

async function redirectsToHttps(
  siteUrl: string,
  fetchPage: (url: string) => Promise<PublicPage>,
): Promise<boolean> {
  const plain = new URL(siteUrl);
  if (plain.protocol === "http:") return false;
  plain.protocol = "http:";
  try {
    const page = await fetchPage(plain.href);
    return page.status >= 400 || page.url.startsWith("https:");
  } catch {
    return true; // There is no plain http version to worry about.
  }
}
