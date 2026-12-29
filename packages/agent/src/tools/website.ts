import {
  crawlSite,
  CrawlError,
  type CrawlOptions,
  type PublicFetch,
  type SitePage,
} from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { companies, type Db } from "@nilobot/db";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { checkWebsite } from "../website/check-website.js";
import { defineTool, ToolError, type Tool } from "./tool.js";

const OVERVIEW_PAGES = 8;
const OVERVIEW_TEXT = 2_000;

/**
 * Tools for the company's own website. The model never picks the site: a page could otherwise
 * talk it into opening an address that carries private information out.
 */
export function websiteTools(db: Db, { fetchPage }: { fetchPage?: PublicFetch } = {}): Tool[] {
  const seam: CrawlOptions = fetchPage ? { fetchPage } : {};

  return [
    defineTool({
      name: "read_website",
      description:
        "Read the start of the main pages of the company's own website. Useful for learning what it offers and how it presents itself.",
      input: z.object({}),
      effect: "read",
      activity: "Reading your website",
      run: async (_, { companyId }) => {
        const address = await websiteOf(db, companyId);
        const { siteUrl, pages, limits } = await friendly(
          crawlSite(address, { maxPages: OVERVIEW_PAGES, maxChecks: 0, budgetMs: 6_000, ...seam }),
        );
        return {
          siteUrl,
          pages: pages.map((page) => summary(page, OVERVIEW_TEXT)),
          otherPages: otherPages(pages),
          notSeen: limits,
        };
      },
    }),
    defineTool({
      name: "read_website_page",
      description: "Read all the text of one page of the company's own website.",
      input: z.object({
        path: z
          .string()
          .regex(/^\/(?![/\\])/, "Must start with a single slash")
          .describe('The page\'s path, such as "/pricing"'),
      }),
      effect: "read",
      activity: "Reading a page on your website",
      run: async ({ path }, { companyId }) => {
        const home = new URL(`https://${await websiteOf(db, companyId)}`);
        const url = new URL(path, home);
        if (url.host !== home.host) throw new ToolError("That is not on the company's website.");
        const { pages } = await friendly(
          crawlSite(url.href, { maxPages: 2, maxChecks: 0, budgetMs: 8_000, ...seam }),
        );
        const page = url.pathname === "/" && !url.search ? pages[0] : pages[1];
        if (!page) throw new ToolError("That page could not be read. It may not exist.");
        return summary(page);
      },
    }),
    defineTool({
      name: "check_website",
      description:
        "Check the company's own website for clear problems: broken links, missing titles, poor mobile support, security and how it appears in Google. Returns findings with evidence, most important first.",
      input: z.object({}),
      effect: "internal",
      activity: "Checking your website for problems",
      run: async (_, { companyId }) => {
        const address = await websiteOf(db, companyId);
        const report = await friendly(checkWebsite(db, { companyId, address }, seam));
        return {
          pagesRead: report.pagesRead,
          findings: report.findings.map(({ severity, title, why, fix, evidence }) => ({
            severity,
            title,
            why,
            fix,
            evidence: evidence.slice(0, 5),
          })),
          notSeen: report.limits,
        };
      },
    }),
  ];
}

async function websiteOf(db: Db, companyId: CompanyId): Promise<string> {
  const [company] = await db.forCompany(companyId, (tx) =>
    tx
      .select({ websiteUrl: companies.websiteUrl })
      .from(companies)
      .where(eq(companies.id, companyId)),
  );
  if (!company) throw new Error("Unknown company");
  if (!company.websiteUrl) throw new ToolError("We do not know of a website for this company.");
  return company.websiteUrl.replace(/^https?:\/\//, "");
}

async function friendly<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch (error) {
    if (error instanceof CrawlError) throw new ToolError(error.message);
    throw error;
  }
}

const summary = ({ url, title, description, text }: SitePage, maxText = text.length) => ({
  url,
  title,
  description,
  text: text.slice(0, maxText),
});

/** Pages it could read next. */
function otherPages(pages: SitePage[]): string[] {
  const read = new Set(pages.map(({ url }) => url));
  const host = pages[0] && new URL(pages[0].url).host;
  const links = pages.flatMap((page) => page.links.map(({ url }) => new URL(url)));
  const own = links.filter((url) => url.host === host && !read.has(url.href));
  return [...new Set(own.map((url) => url.pathname))].slice(0, 40);
}
