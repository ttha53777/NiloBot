import { describe, expect, it } from "vitest";
import { crawlSite, CrawlError, siteName } from "./crawl-site.js";
import { BlockedUrlError, PrivateAddressError, type PublicPage } from "./public-fetch.js";
import { readPage } from "./read-page.js";

type Answer = string | Partial<PublicPage> | Error;

/** A pretend website. Anything not listed is a 404, and plain http redirects to https. */
function site(answers: Record<string, Answer>) {
  const requests: string[] = [];
  const fetchPage = (url: string): Promise<PublicPage> => {
    requests.push(url);
    const answer = answers[url] ?? answers[url.replace(/^http:/, "https:")] ?? { status: 404 };
    if (answer instanceof Error) return Promise.reject(answer);
    const body = typeof answer === "string" ? answer : "";
    return Promise.resolve({
      url: url in answers ? url : url.replace(/^http:/, "https:"),
      status: 200,
      contentType: "text/html",
      robotsTag: null,
      body: Buffer.from(body),
      ...(typeof answer === "string" ? {} : answer),
    });
  };
  return {
    requests,
    fetchPage,
    crawl: (address = "shop.test") => crawlSite(address, { fetchPage }),
  };
}
const linksTo = (...hrefs: string[]) => hrefs.map((href) => `<a href="${href}">x</a>`).join("");
const robots = (text: string) => ({ body: Buffer.from(text), contentType: "text/plain" });

describe("crawlSite", () => {
  it("reads pages on the same site once, homepage first", async () => {
    const { crawl, requests } = site({
      "https://shop.test/": linksTo(
        "/index.html",
        "/about",
        "/about/",
        "/about#team",
        "https://www.shop.test/faq",
      ),
      "https://shop.test/about": linksTo("/", "mailto:a@shop.test"),
      "https://www.shop.test/faq": "",
    });
    const result = await crawl();
    expect(result.pages.map(({ url }) => url)).toEqual([
      "https://shop.test/",
      "https://shop.test/about",
      "https://www.shop.test/faq",
    ]);
    expect(result).toMatchObject({ broken: [], redirectsToHttps: true, limits: [] });
    expect(requests.filter((url) => url.includes("about"))).toHaveLength(1);
    expect(requests.some((url) => url.includes("other.test"))).toBe(false);
  });

  it("reports missing and failing pages, and where they are linked from", async () => {
    const { crawl } = site({
      "https://shop.test/": linksTo("/gone", "/down"),
      "https://shop.test/down": { status: 503 },
    });
    expect((await crawl()).broken).toEqual([
      {
        kind: "page",
        url: "https://shop.test/gone",
        status: 404,
        linkedFrom: ["https://shop.test/"],
      },
      {
        kind: "page",
        url: "https://shop.test/down",
        status: 503,
        linkedFrom: ["https://shop.test/"],
      },
    ]);
  });

  it("does not call a page broken when it only refuses or fails to reach us", async () => {
    const { crawl } = site({
      "https://shop.test/": linksTo("/private", "/slow"),
      "https://shop.test/private": { status: 403 },
      "https://shop.test/slow": new Error("timeout"),
    });
    const result = await crawl();
    expect(result.broken).toEqual([]);
    expect(result.limits.sort()).toEqual(["refused", "unreachable"]);
  });

  it("skips files, nofollow links and links that could change something", async () => {
    const { crawl, requests } = site({
      "https://shop.test/":
        linksTo(
          "/menu.pdf",
          "/logout",
          "/?add-to-cart=5",
          "/cart/",
          "/my-account",
          "/how-to-remove-stains",
        ) + '<a href="/secret" rel="nofollow">x</a>',
      "https://shop.test/how-to-remove-stains": "",
    });
    expect((await crawl()).pages).toHaveLength(2);
    expect(requests.some((url) => /pdf|logout|cart|account|secret/.test(url))).toBe(false);
  });

  it("obeys robots.txt, including after a redirect", async () => {
    const { crawl, requests } = site({
      "https://shop.test/robots.txt": robots("User-agent: *\nDisallow: /admin"),
      "https://shop.test/": linksTo("/admin", "https://www.shop.test/admin/x", "/moved"),
      "https://shop.test/moved": { url: "https://shop.test/admin/new" },
    });
    const result = await crawl();
    expect(result.pages).toHaveLength(1);
    expect(result.limits).toContain("robots");
    expect(requests.some((url) => url.includes("admin"))).toBe(false);
  });

  it("stays out completely when asked, and notices that Google is kept out too", async () => {
    const { crawl, requests } = site({
      "https://shop.test/robots.txt": robots("User-agent: *\nDisallow: /"),
      "https://shop.test/": "hello",
    });
    expect(await crawl()).toMatchObject({ pages: [], hiddenFromGoogle: true, limits: ["robots"] });
    expect(requests).toEqual(["https://shop.test/robots.txt"]);
  });

  it("starts at the homepage when given another page, then reads that page", async () => {
    const { crawl, requests } = site({
      "https://shop.test/": linksTo("/a", "/market?utm_source=x"),
      "https://shop.test/a": "",
      "https://shop.test/market": "",
    });
    const result = await crawl("https://shop.test/market?gad_source=1&gclid=abc#top");
    expect(result.siteUrl).toBe("https://shop.test/");
    const pages = requests.filter((url) => url.startsWith("https:"));
    expect(pages.slice(1, 3)).toEqual(["https://shop.test/", "https://shop.test/market"]);
    expect(result.pages).toHaveLength(3);
  });

  it("returns what it has when time runs out, however slow the site is", async () => {
    const { fetchPage } = site({
      "https://shop.test/": linksTo("/fast", "/stuck"),
      "https://shop.test/fast": "",
    });
    const started = Date.now();
    const result = await crawlSite("shop.test", {
      budgetMs: 100,
      fetchPage: (url, request) =>
        url.endsWith("/stuck")
          ? new Promise((_, reject) =>
              request?.signal?.addEventListener("abort", () => reject(new Error("aborted"))),
            )
          : fetchPage(url),
    });
    expect(Date.now() - started).toBeLessThan(1_000);
    expect(result.pages).toHaveLength(2);
    expect(result).toMatchObject({ broken: [], limits: ["time-limit"] });
  });

  it("finds missing images and dead links to other sites", async () => {
    const { crawl } = site({
      "https://shop.test/":
        linksTo("https://other.test/gone", "https://other.test/ok", "https://picky.test/") +
        linksTo("https://unregistered.test/", "https://private.test/", "https://down.test/") +
        linksTo("https://www.linkedin.com/in/x", "https://facebook.test/sharer.php?u=x") +
        '<img src="/ok.png"><img src="https://cdn.test/gone.png">',
      "https://shop.test/ok.png": { contentType: "image/png" },
      "https://other.test/ok": "",
      "https://picky.test/": { status: 403 },
      "https://unregistered.test/": new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }),
      "https://private.test/": new PrivateAddressError("x"),
      "https://down.test/": new TypeError("fetch failed", { cause: { code: "ECONNREFUSED" } }),
    });
    const result = await crawl();
    expect(result.broken.map(({ kind, url }) => `${kind} ${url}`).sort()).toEqual([
      "image https://cdn.test/gone.png",
      "other-site https://other.test/gone",
      "other-site https://private.test/",
      "other-site https://unregistered.test/",
    ]);
    expect(result.limits).toEqual([]);
  });

  it("asks twice, so a passing glitch is not reported", async () => {
    const { fetchPage } = site({
      "https://shop.test/": linksTo("/a", "https://other.test/b"),
      "https://shop.test/a": "",
      "https://other.test/b": "",
    });
    const asked = new Set<string>();
    const result = await crawlSite("shop.test", {
      fetchPage: async (url) => {
        const page = await fetchPage(url);
        const first = /\/[ab]$/.test(url) && !asked.has(url);
        asked.add(url);
        return first ? { ...page, status: 404 } : page;
      },
    });
    expect(result.broken).toEqual([]);
  });

  it("goes easy on a site that asks for pauses", async () => {
    let running = 0;
    let most = 0;
    const answers: Record<string, Answer> = {
      "https://shop.test/robots.txt": robots("User-agent: *\nCrawl-delay: 10"),
      "https://shop.test/": linksTo(...Array.from({ length: 50 }, (_, i) => `/${i}`)),
    };
    for (let i = 0; i < 50; i++) answers[`https://shop.test/${i}`] = "";
    const { fetchPage, requests } = site(answers);
    await crawlSite("shop.test", {
      fetchPage: async (url) => {
        most = Math.max(most, ++running);
        await new Promise((resolve) => setTimeout(resolve, 1));
        running -= 1;
        return fetchPage(url);
      },
    });
    expect(most).toBeLessThanOrEqual(4); // Three, plus the one http check.
    expect(requests.length).toBeLessThanOrEqual(32);
  });

  it("stops at the page limit", async () => {
    const answers: Record<string, Answer> = {};
    for (let i = 0; i < 100; i++)
      answers[`https://shop.test/${i}`] = linksTo(`/${i + 1}`, `/${i + 2}`);
    const { crawl } = site({ "https://shop.test/": linksTo("/0"), ...answers });
    const result = await crawl();
    expect(result.pages).toHaveLength(30);
    expect(result.limits).toEqual(["page-limit"]);
  });

  it("falls back to http, and notices when http does not lead to https", async () => {
    const insecure = site({
      "https://shop.test/robots.txt": new Error("refused"),
      "http://shop.test/robots.txt": { status: 404 },
      "http://shop.test/": "hi",
    });
    expect((await insecure.crawl()).siteUrl).toBe("http://shop.test/");
    const both = site({ "https://shop.test/": "hi", "http://shop.test/": "hi" });
    expect(await both.crawl()).toMatchObject({
      siteUrl: "https://shop.test/",
      redirectsToHttps: false,
    });
  });

  it("does not call a site insecure because one redirect drops to http", async () => {
    const { crawl } = site({
      "https://shop.test/": { url: "http://shop.test/home" },
      "https://shop.test/home": "hi",
      "http://shop.test/home": "hi",
    });
    expect(await crawl()).toMatchObject({
      siteUrl: "https://shop.test/home",
      redirectsToHttps: false,
    });
  });

  it.each([
    ["not a url", {}, "does not look like"],
    ["ftp://shop.test", {}, "does not look like"],
    ["shop.test", {}, "error \\(404\\)"],
    ["shop.test", { "https://shop.test/": { contentType: "application/pdf" } }, "not a web page"],
    ["shop.test", { "https://shop.test/robots.txt": { status: 503 } }, "server problems"],
    ["shop.test", { "https://shop.test/robots.txt": new BlockedUrlError("x") }, "not a public"],
  ] as [string, Record<string, Answer>, string][])(
    "explains why it cannot read %s (%#)",
    async (address, answers, message) => {
      const attempt = site(answers).crawl(address);
      await expect(attempt).rejects.toThrow(CrawlError);
      await expect(attempt).rejects.toThrow(new RegExp(message));
    },
  );
});

it.each(["shop.test", " https://WWW.shop.test/a?gclid=1#b "])("names the site in %j", (address) => {
  expect(siteName(address)).toBe("shop.test");
});

describe("readPage", () => {
  const read = (body: string | Buffer, page: Partial<PublicPage> = {}) =>
    readPage({
      url: "https://shop.test/a/",
      status: 200,
      contentType: "text/html",
      robotsTag: null,
      body: Buffer.from(body),
      ...page,
    });

  it("pulls out the parts that matter", () => {
    const page = read(`<html lang="en"><head><title> Joe's
      Bakery </title><meta name="Description" content="Fresh bread">
      <meta name="viewport" content="width=device-width"><link rel="canonical" href="/a"></head>
      <body><svg><title>icon</title></svg><h1>Bread</h1><p>Baked</p><p>daily</p>
      <script>var hidden</script><img src="a"><img src="b" alt=""><a href="b#top">x</a></body>`);
    expect(page).toMatchObject({
      title: "Joe's Bakery",
      description: "Fresh bread",
      headings: ["Bread"],
      language: "en",
      canonical: "https://shop.test/a",
      hasViewport: true,
      noindex: false,
      imagesWithoutAlt: 1,
      links: [{ url: "https://shop.test/a/b", follow: true }],
      needsBrowser: false,
    });
    expect(page.text).toBe("Bread Baked daily x");
  });

  it.each([
    ['<meta name="robots" content="noindex, follow">', null, true],
    ["", "noindex", true],
    ["", "googlebot: noindex", true],
    ["", "otherbot: noindex", false],
    ['<meta name="robots" content="index">', "max-snippet: 10", false],
  ])("reads noindex from %j and header %j", (html, robotsTag, expected) => {
    expect(read(html, { robotsTag }).noindex).toBe(expected);
  });

  it("reads old encodings", () => {
    const latin1 = Buffer.from('<meta charset="iso-8859-1"><title>Café</title>', "latin1");
    expect(read(latin1).title).toBe("Café");
    const inHeader = Buffer.from("<title>Café</title>", "latin1");
    const contentType = "text/html; charset=ISO-8859-1";
    expect(read(inHeader, { contentType }).title).toBe("Café");
    expect(read("<title>Café – bar</title>").title).toBe("Café – bar");
  });

  it.each([
    ["© 2025 Shop", 2025],
    ["©2015–2026 Shop", 2026],
    ["Copyright Shop 2024", 2024],
    ["© Shop. Since 1985", null],
    ["Call 555 2020", null],
  ])("reads the copyright year from %j", (text, year) => {
    expect(read(`<p>${text}</p>`).copyrightYear).toBe(year);
  });

  it("notices pages that are empty until scripts run", () => {
    expect(read('<div id="root"></div><script src="app.js"></script>').needsBrowser).toBe(true);
    expect(read("<p>Closed for summer</p><script></script>").needsBrowser).toBe(false);
  });
});
