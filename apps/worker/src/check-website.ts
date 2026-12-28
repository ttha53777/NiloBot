// Checks a website from the command line: pnpm check-website example.com
// It runs directly instead of as background work, so it is safe while the worker is running.
import { checkWebsite, type WebsiteReport } from "@nilobot/agent";
import { CrawlError, siteName } from "@nilobot/capabilities";
import { companies, connect, migrateDatabase, type Db } from "@nilobot/db";
import { eq } from "drizzle-orm";

const LIMITS: Record<WebsiteReport["limits"][number], string> = {
  "page-limit": "The site has more pages than I read.",
  "time-limit": "I ran out of time before reading everything.",
  "links-unchecked": "There were more links and images than I had time to check.",
  robots: "The site asks crawlers to stay out of some or all pages, so I did not read those.",
  refused: "Some pages turned me away.",
  unreachable: "Some pages did not load for me. That may be a problem on my side.",
  "needs-browser":
    "Some pages only show their content in a real browser, so I could not judge them.",
};
const HEADINGS = { high: "FIX FIRST", medium: "WORTH FIXING", low: "NICE TO HAVE" };
const MAX_EVIDENCE = 5;

function print({ siteUrl, pagesRead, findings, limits }: WebsiteReport, ms: number): void {
  console.log(`\n${siteUrl}`);
  console.log(
    `Read ${pagesRead} ${pagesRead === 1 ? "page" : "pages"}, found ${findings.length} ${findings.length === 1 ? "problem" : "problems"} in ${(ms / 1000).toFixed(1)} seconds.`,
  );
  let severity = "";
  for (const [index, finding] of findings.entries()) {
    if (finding.severity !== severity) {
      severity = finding.severity;
      console.log(`\n${HEADINGS[finding.severity]}`);
    }
    console.log(`\n${index + 1}. ${finding.title}`);
    console.log(`   Why:  ${finding.why}`);
    console.log(`   Fix:  ${finding.fix}`);
    for (const evidence of finding.evidence.slice(0, MAX_EVIDENCE)) console.log(`   - ${evidence}`);
    const more = finding.evidence.length - MAX_EVIDENCE;
    if (more > 0) console.log(`   - and ${more} more`);
  }
  if (limits.length > 0) {
    console.log("\nWHAT I COULD NOT SEE");
    for (const limit of limits) console.log(`- ${LIMITS[limit]}`);
  }
  console.log();
}

/** Checking the same address again adds to the same company. */
async function findOrAddCompany(db: Db, websiteUrl: string) {
  const [known] = await db.select().from(companies).where(eq(companies.websiteUrl, websiteUrl));
  if (known) return known.id;
  const [added] = await db.insert(companies).values({ websiteUrl }).returning();
  if (!added) throw new Error("The company was not saved");
  return added.id;
}

const address = process.argv[2];
const databaseUrl = process.env["DATABASE_URL"];
if (!address) {
  console.error("Usage: pnpm check-website example.com");
  process.exitCode = 1;
} else if (!databaseUrl) {
  console.error("DATABASE_URL is not set. Copy .env.example to .env.");
  process.exitCode = 1;
} else {
  await migrateDatabase(databaseUrl);
  const database = connect(databaseUrl);
  try {
    const companyId = await findOrAddCompany(database.db, siteName(address));
    const started = performance.now();
    const report = await checkWebsite(database.db, { companyId, address });
    print(report, performance.now() - started);
  } catch (error) {
    if (!(error instanceof CrawlError)) throw error;
    console.error(error.message);
    process.exitCode = 1;
  } finally {
    await database.close();
  }
}
