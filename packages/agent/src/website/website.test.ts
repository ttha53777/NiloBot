import type { BrokenLink, SiteCrawl, SitePage } from "@nilobot/capabilities";
import { companies, websiteFindings, websitePages } from "@nilobot/db";
import { createTestDatabase } from "@nilobot/db/testing";
import { describe, expect, it } from "vitest";
import { checkWebsite } from "./check-website.js";
import { findProblems } from "./find-problems.js";

const goodPage = (path = "", change: Partial<SitePage> = {}): SitePage => ({
  url: `https://shop.test/${path}`,
  title: `Page ${path}`,
  description: "Good",
  headings: ["Hello"],
  text: "Hello",
  language: "en",
  canonical: null,
  noindex: false,
  hasViewport: true,
  imagesWithoutAlt: 0,
  images: [],
  copyrightYear: null,
  links: [],
  needsBrowser: false,
  ...change,
});
const site = (change: Partial<SiteCrawl> = {}): SiteCrawl => ({
  siteUrl: "https://shop.test/",
  pages: [goodPage(), goodPage("about")],
  broken: [],
  redirectsToHttps: true,
  hiddenFromGoogle: false,
  limits: [],
  ...change,
});
const rules = (change: Partial<SiteCrawl>) =>
  findProblems(site(change)).map(({ rule, severity }) => `${rule} ${severity}`);
const home = (change: Partial<SitePage>) => ({ pages: [goodPage("", change)] });
const broken = (status: number, from: string, kind: BrokenLink["kind"] = "page") => ({
  broken: [{ kind, url: "https://shop.test/x", status, linkedFrom: [`https://shop.test/${from}`] }],
});

describe("findProblems", () => {
  it("finds nothing wrong with a good site", () => {
    expect(findProblems(site())).toEqual([]);
  });

  it.each([
    ["homepage-hidden high", { hiddenFromGoogle: true, pages: [] }],
    ["homepage-hidden high", home({ noindex: true })],
    ["not-secure high", { siteUrl: "http://shop.test/", redirectsToHttps: false }],
    ["no-https-redirect medium", { redirectsToHttps: false }],
    ["broken-links high", broken(404, "")],
    ["broken-links medium", broken(404, "about")],
    ["failing-pages high", broken(500, "")],
    ["broken-images high", broken(404, "", "image")],
    ["broken-images medium", broken(404, "about", "image")],
    ["broken-outside-links medium", broken(404, "", "other-site")],
    ["old-copyright low", home({ copyrightYear: 2020 })],
    ["not-mobile-ready high", home({ hasViewport: false })],
    ["pages-hidden low", { pages: [goodPage(), goodPage("thanks", { noindex: true, title: "" })] }],
    ["missing-title high", home({ title: "" })],
    [
      "duplicate-titles medium",
      { pages: [goodPage("a", { title: "T" }), goodPage("b", { title: "t" })] },
    ],
    ["missing-description medium", home({ description: "" })],
    ["missing-description low", { pages: [goodPage(), goodPage("a", { description: "" })] }],
    ["missing-heading low", home({ headings: [] })],
    ["images-without-text low", home({ imagesWithoutAlt: 2 })],
    ["missing-language low", home({ language: "" })],
  ] as [string, Partial<SiteCrawl>][])("finds %s", (expected, change) => {
    expect(rules(change)).toEqual([expected]);
  });

  it("gives last year's copyright notice until the end of January", () => {
    const old = site(home({ copyrightYear: 2025 }));
    expect(findProblems(old, new Date("2026-01-20"))).toEqual([]);
    expect(findProblems(old, new Date("2026-02-01"))).toHaveLength(1);
  });

  it("does not count a known copy of a page as a duplicate", () => {
    const copy = goodPage("b", { title: "T", canonical: "https://shop.test/a" });
    expect(rules({ pages: [goodPage("a", { title: "T" }), copy] })).toEqual([]);
  });

  it("does not judge pages it could not really see", () => {
    const empty = {
      needsBrowser: true,
      title: "",
      description: "",
      headings: [],
      hasViewport: false,
    };
    expect(rules(home(empty))).toEqual([]);
  });

  it("puts the most important problems first", () => {
    const pages = [goodPage("", { headings: [], imagesWithoutAlt: 1, hasViewport: false })];
    expect(rules({ pages, redirectsToHttps: false })[0]).toBe("not-mobile-ready high");
    expect(rules({ pages, redirectsToHttps: false })[1]).toBe("no-https-redirect medium");
  });
});

it("saves the pages and ranked findings for the company", async () => {
  const database = await createTestDatabase();
  try {
    const [company] = await database.admin
      .insert(companies)
      .values({ name: "Shop", websiteUrl: "shop.test" })
      .returning();
    const report = await checkWebsite(
      database.db,
      { companyId: company!.id, address: "shop.test" },
      {
        fetchPage: (url) =>
          Promise.resolve({
            url,
            status: url.endsWith("/") ? 200 : 404,
            contentType: "text/html",
            robotsTag: null,
            // Postgres cannot store NUL. The HTML parser replaces it.
            body: Buffer.from("<title>Shop\0</title><p>We sell bread</p>"),
          }),
      },
    );
    const scope = { companyId: company!.id, checkId: report.checkId };
    expect(await database.admin.select().from(websitePages)).toMatchObject([
      { ...scope, url: "https://shop.test/", title: "Shop\uFFFD", text: "We sell bread" },
    ]);
    const saved = await database.admin.select().from(websiteFindings).orderBy(websiteFindings.rank);
    expect(saved).toMatchObject(
      report.findings.map((finding, index) => ({ ...scope, ...finding, rank: index + 1 })),
    );
    expect(saved.length).toBeGreaterThan(1);
  } finally {
    await database.close();
  }
});
