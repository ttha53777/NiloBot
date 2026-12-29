import { siteName } from "@nilobot/capabilities";
import type { CompanyId } from "@nilobot/core";
import type { Db } from "@nilobot/db";

/**
 * Finds a company by its name or website address, or adds it. Only for our command line: two
 * real companies can share a name.
 */
export async function findOrAddCompany(db: Db, nameOrAddress: string): Promise<CompanyId> {
  const isAddress = /^\S+\.\S+$/.test(nameOrAddress.trim());
  const name = isAddress ? siteName(nameOrAddress) : nameOrAddress.trim();
  return db.findOrAddCompany({ name, websiteUrl: isAddress ? name : null });
}
