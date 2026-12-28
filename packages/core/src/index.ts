// @nilobot/core: shared domain types and IDs. See docs/architecture.md.

declare const brand: unique symbol;

/** Identifies the company that business data belongs to. Every business record has one. */
export type CompanyId = string & { readonly [brand]: "CompanyId" };

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Checks an ID that came from outside, such as a URL or a job payload. */
export function parseCompanyId(value: string): CompanyId {
  const id = value.toLowerCase();
  if (!UUID.test(id)) throw new Error("Invalid company ID");
  return id as CompanyId;
}

export * from "./ideas.js";
export * from "./messages.js";
