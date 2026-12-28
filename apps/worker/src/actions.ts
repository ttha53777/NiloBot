import type { CompanyId, IdeaAction } from "@nilobot/core";
import type { Db } from "@nilobot/db";

/** Does what the owner said yes to. Only the policy gate may call this. */
export function carryOut(_db: Db, _companyId: CompanyId, action: IdeaAction): Promise<string> {
  switch (action.kind) {
    case "email_draft":
      return Promise.resolve("Your email is not connected, so please copy the text above.");
    case "advice":
      return Promise.resolve("Good. I will leave it with you.");
  }
}
