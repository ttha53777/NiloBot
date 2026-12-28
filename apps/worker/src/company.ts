import { siteName } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import { companies, type Db } from "@nilobot/db";
import { eq } from "drizzle-orm";

/**
 * Finds a company by its name or website address, or adds it. Only for our command line: two
 * real companies can share a name.
 */
export async function findOrAddCompany(db: Db, nameOrAddress: string): Promise<CompanyId> {
  const isAddress = /^\S+\.\S+$/.test(nameOrAddress.trim());
  const name = isAddress ? siteName(nameOrAddress) : nameOrAddress.trim();
  const [known] = await db
    .select()
    .from(companies)
    .where(isAddress ? eq(companies.websiteUrl, name) : eq(companies.name, name));
  if (known) return known.id;
  const [added] = await db
    .insert(companies)
    .values({ name, websiteUrl: isAddress ? name : null })
    .returning();
  if (!added) throw new Error("The company was not saved");
  return added.id;
}
