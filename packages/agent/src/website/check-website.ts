import { crawlSite, type CrawlLimit, type CrawlOptions } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { websiteChecks, websiteFindings, websitePages, type Db } from "@nilobot/db";
import { findProblems, type Finding } from "./find-problems.js";

export interface WebsiteReport {
  checkId: string;
  siteUrl: string;
  pagesRead: number;
  /** Most important first. */
  findings: Finding[];
  limits: CrawlLimit[];
}

/** Reads a company's website, finds the clear problems and saves everything. */
export async function checkWebsite(
  db: Db,
  { companyId, address }: { companyId: CompanyId; address: string },
  options?: CrawlOptions,
): Promise<WebsiteReport> {
  const site = await crawlSite(address, options);
  const findings = findProblems(site);
  const { siteUrl, limits } = site;

  const checkId = await db.forCompany(companyId, async (tx) => {
    const [check] = await tx
      .insert(websiteChecks)
      .values({ companyId, siteUrl, limits })
      .returning({ id: websiteChecks.id });
    if (!check) throw new Error("The website check was not saved");
    const scope = { companyId, checkId: check.id };
    if (site.pages.length > 0) {
      await tx.insert(websitePages).values(
        site.pages.map(({ url, title, description, text }) => ({
          ...scope,
          url,
          title,
          description,
          text,
        })),
      );
    }
    if (findings.length > 0) {
      await tx
        .insert(websiteFindings)
        .values(findings.map((finding, index) => ({ ...scope, ...finding, rank: index + 1 })));
    }
    return check.id;
  });
  return { checkId, siteUrl, pagesRead: site.pages.length, findings, limits };
}
