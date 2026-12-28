import robotsParser from "robots-parser";
import {
  BlockedUrlError,
  PrivateAddressError,
  fetchPublicUrl,
  type PublicFetch,
  type PublicPage,
} from "./public-fetch.js";
import { readPage, type SitePage } from "./read-page.js";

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
  /** Some links and images were not checked. */
  | "links-unchecked"
  /** robots.txt asks us not to read some pages. */
  | "robots"
  /** Some pages turned us away. */
  | "refused"
  /** Some pages did not load for us. */
  | "unreachable"
  /** Some pages show their content only after scripts run. */
  | "needs-browser";

/** Something that is missing (404, 410), failed (5xx) or unreachable for everyone, both times. */
export interface BrokenLink {
  kind: "page" | "other-site" | "image";
  url: string;
  /** Null when the website it points to does not exist. */
  status: number | null;
  /** The pages that link to it or show it. */
  linkedFrom: string[];
}

export interface SiteCrawl {
  /** The homepage, after redirects. */
  siteUrl: string;
  /** Pages we read, homepage first. Empty if robots.txt does not allow us in. */
  pages: SitePage[];
  broken: BrokenLink[];
  /** False when the plain http address works and does not lead to https. */
  redirectsToHttps: boolean;
  /** robots.txt keeps Google away from the homepage. */
  hiddenFromGoogle: boolean;
  limits: CrawlLimit[];
}

export interface CrawlOptions {
  /** Includes missing and failing pages. */
  maxPages?: number;
  /** Links and images to check without reading them. */
  maxChecks?: number;
  /** Time for everything. The homepage may take longer, since there is no report without it. */
  budgetMs?: number;
  fetchPage?: PublicFetch;
}

const CONCURRENCY = 10;
// For sites that ask crawlers to go slowly.
const GENTLE_CONCURRENCY = 3;
const HOMEPAGE_TIMEOUT_MS = 8_000;
const MAX_CHECKS_PER_OTHER_SITE = 5;
const FILE = /\.(?!html?$|php$|aspx?$|jsp$)[a-z0-9]{2,5}$/i;
// Links like these can change something on a badly built site, even though we only read.
const ACTION =
  /add[-_]to[-_]cart|[?&]action=|[/?&=](log-?out|sign-?out|unsubscribe|delete|remove)([/?&=]|$)/i;

// Every shop and login system has these, and they say nothing about the business.
const UTILITY = /\/(cart|basket|checkout|my-account|account|log-?in|sign-?in|wp-login\.php)(\/|$)/i;
// Buttons that open another app, and a site that turns away everything but browsers.
const NOT_CHECKABLE =
  /\/calendar\/(render|action)|[/.]share(r|Article)?([/?.]|$)|\/intent\/|[/.]linkedin\.com\//i;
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
const isGone = (status: number) => status === 404 || status === 410;
/** Its name is not registered, or it points into a private network. */
const leadsNowhere = (error: unknown) =>
  error instanceof PrivateAddressError ||
  (error instanceof Error && (error.cause as { code?: unknown } | undefined)?.code === "ENOTFOUND");
const isHtml = (page: PublicPage) =>
  /^(text\/html|application\/xhtml)/i.test(page.contentType ?? "");

interface Robots {
  allows(url: string): boolean;
  hidesFromGoogle(url: string): boolean;
  /** The site asks crawlers to pause between pages. */
  asksForPauses: boolean;
}

interface Link {
  kind: BrokenLink["kind"];
  url: string;
  linkedFrom: Set<string>;
}

interface Job {
  link: Link;
  run: (link: Link) => Promise<void>;
}

/**
 * Reads the public pages of one website within a time budget.
 *
 * This is one short visit that a person asked for, so it does not wait out a Crawl-delay,
 * which would take minutes. It makes fewer requests to those sites instead. Repeated,
 * unattended visits must respect the delay.
 */
export async function crawlSite(
  address: string,
  {
    maxPages = 30,
    maxChecks = 60,
    budgetMs = 2_200,
    fetchPage = fetchPublicUrl,
  }: CrawlOptions = {},
): Promise<SiteCrawl> {
  const started = Date.now();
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

  const signal = AbortSignal.timeout(Math.max(budgetMs - (Date.now() - started), budgetMs / 2));
  const leadsToHttps = redirectsToHttps(siteUrl, fetchPage, signal);
  const homepage = readPage(home);
  const pages = new Map([[pageKey(siteUrl), homepage]]);
  const broken: { link: Link; status: number | null }[] = [];
  const links = new Map<string, Link>();
  const toRead: Link[] = [];
  const ownChecks: Link[] = [];
  const outsideChecks: Link[] = [];
  const checksPerSite = new Map<string, number>();
  const isOwn = (url: string) => siteOf(url) === siteOf(siteUrl);

  const addLink = (kind: Link["kind"], address: string, from: string | null) => {
    const url = withoutTracking(address);
    const key = kind === "page" ? pageKey(url) : `${kind} ${url}`;
    const known = links.get(key);
    if (known) {
      if (from) known.linkedFrom.add(from);
      return;
    }
    const link: Link = { kind, url, linkedFrom: new Set(from ? [from] : []) };
    links.set(key, link);
    if (kind === "page" && pages.has(key)) return;
    if (isOwn(url) && !robots.allows(url)) {
      if (kind === "page") limits.add("robots");
    } else if (kind === "page") {
      toRead.push(link);
    } else {
      const site = siteOf(url);
      const checks = checksPerSite.get(site) ?? 0;
      if (kind === "other-site" && checks >= MAX_CHECKS_PER_OTHER_SITE) {
        limits.add("links-unchecked");
        return;
      }
      checksPerSite.set(site, checks + 1);
      (isOwn(url) ? ownChecks : outsideChecks).push(link);
    }
  };
  const addLinksOf = (page: SitePage) => {
    for (const { url, follow } of page.links) {
      if (ACTION.test(url)) continue;
      const { pathname } = new URL(url);
      if (!isOwn(url)) {
        if (!NOT_CHECKABLE.test(url)) addLink("other-site", url, page.url);
      } else if (follow && !FILE.test(pathname) && !UTILITY.test(pathname))
        addLink("page", url, page.url);
    }
    for (const url of page.images) addLink("image", url, page.url);
  };

  let refusedUs = false;
  const noteRefusal = (status: number, url: string) => {
    if (!isOwn(url)) return; // Other sites often turn away anything that is not a browser.
    limits.add("refused");
    if (status === 429) refusedUs = true; // We were asked to slow down, so stop.
  };

  const read = async (link: Link) => {
    const { url } = link;
    let page = await fetchPage(url, { signal });
    if (isGone(page.status) || page.status >= 500) page = await fetchPage(url, { signal });
    if (isGone(page.status) || page.status >= 500) {
      broken.push({ link, status: page.status });
    } else if (page.status >= 400) {
      noteRefusal(page.status, url);
    } else if (page.status === 200 && isHtml(page) && isOwn(page.url)) {
      const key = pageKey(page.url);
      if (pages.has(key) || !robots.allows(page.url)) return;
      const content = readPage(page);
      pages.set(key, content);
      addLinksOf(content);
    }
  };

  /** Returns null if the website does not exist. */
  const statusOf = async (url: string, method: "GET" | "HEAD") => {
    try {
      const { status } = await fetchPage(url, { signal, method });
      if (status === 429) noteRefusal(status, url);
      return status;
    } catch (error) {
      if (leadsNowhere(error)) return null;
      throw error;
    }
  };
  const check = async (link: Link) => {
    const first = await statusOf(link.url, "HEAD");
    if (first !== null && !isGone(first)) return;
    // Some servers answer HEAD wrongly, so ask again the way a browser would.
    const status = await statusOf(link.url, "GET");
    if (status === null || isGone(status)) broken.push({ link, status });
  };

  // If someone gave us a particular page, read it right after the homepage.
  addLink("page", new URL(typed.pathname + typed.search, siteUrl).href, null);
  addLinksOf(homepage);

  let reads = 1;
  let checks = 0;
  let overflowed = false;
  const nextOwnJob = (): Job | null => {
    if (refusedUs) return null;
    const page = reads < maxPages ? toRead.shift() : undefined;
    if (page) {
      reads += 1;
      return { link: page, run: read };
    }
    if (checks >= maxChecks) return null;
    // Pages over the limit can still be checked, unless the site wants us to go easy.
    const link = ownChecks.shift() ?? (robots.asksForPauses ? undefined : toRead.shift());
    if (!link) return null;
    if (link.kind === "page") overflowed = true;
    checks += 1;
    return { link, run: check };
  };
  const nextOutsideJob = (): Job | null => {
    const link = checks < maxChecks ? outsideChecks.shift() : undefined;
    if (!link) return null;
    checks += 1;
    return { link, run: check };
  };

  // Other sites get their own lane, so being gentle with this one does not hold them up.
  const lanes = [
    {
      next: nextOwnJob,
      size: robots.asksForPauses ? GENTLE_CONCURRENCY : CONCURRENCY,
      running: new Set<Promise<void>>(),
    },
    { next: nextOutsideJob, size: CONCURRENCY, running: new Set<Promise<void>>() },
  ];
  for (;;) {
    for (const { next, size, running } of lanes) {
      while (running.size < size && !signal.aborted) {
        const job = next();
        if (!job) break;
        const done: Promise<void> = job
          .run(job.link)
          .catch((error: unknown) => {
            if (signal.aborted) {
              limits.add(job.link.kind === "page" ? "time-limit" : "links-unchecked");
            } else if (job.link.kind === "page" && !(error instanceof BlockedUrlError)) {
              limits.add("unreachable");
            }
          })
          .finally(() => running.delete(done));
        running.add(done);
      }
    }
    const running = lanes.flatMap((lane) => [...lane.running]);
    if (running.length === 0) break;
    await Promise.race(running);
  }

  if (overflowed || toRead.length > 0) limits.add(reads >= maxPages ? "page-limit" : "time-limit");
  if (ownChecks.length + outsideChecks.length > 0) limits.add("links-unchecked");

  const readPages = [...pages.values()];
  if (readPages.some((page) => page.needsBrowser)) limits.add("needs-browser");
  return {
    siteUrl,
    pages: readPages,
    broken: broken.map(({ link, status }) => ({
      kind: link.kind,
      url: link.url,
      status,
      linkedFrom: [...link.linkedFrom],
    })),
    redirectsToHttps: await leadsToHttps,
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
  fetchPublic: PublicFetch,
): Promise<{ url: string; home: PublicPage | null; robots: Robots }> {
  const fetchPage = (url: string) =>
    fetchPublic(url, { signal: AbortSignal.timeout(HOMEPAGE_TIMEOUT_MS) });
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
    asksForPauses: (rules.getCrawlDelay("NiloBot") ?? 0) > 0,
  };
}

async function redirectsToHttps(
  siteUrl: string,
  fetchPage: PublicFetch,
  signal: AbortSignal,
): Promise<boolean> {
  const plain = new URL(siteUrl);
  if (plain.protocol === "http:") return false;
  plain.protocol = "http:";
  try {
    const page = await fetchPage(plain.href, { signal });
    return page.status >= 400 || page.url.startsWith("https:");
  } catch {
    return true; // There is no plain http version, or we could not tell.
  }
}
