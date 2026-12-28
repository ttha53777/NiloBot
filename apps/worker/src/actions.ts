import { NotConnectedError } from "@nilobot/capabilities";
import type { CompanyId, IdeaAction } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import { openApps } from "./apps.js";

/** Does what the owner said yes to. Only the policy gate may call this. */
export async function carryOut(db: Db, companyId: CompanyId, action: IdeaAction): Promise<string> {
  switch (action.kind) {
    case "email_draft":
      if (process.env["ENCRYPTION_KEY"] && process.env["COMPOSIO_API_KEY"]) {
        try {
          await openApps(db, process.env).google().draftEmail(companyId, action);
          return "Done. The draft is in your Gmail. Nothing was sent.";
        } catch (error) {
          if (!(error instanceof NotConnectedError)) throw error;
        }
      }
      return "I cannot write drafts in your email yet, so please copy the text above. Connect Gmail, again if you did before, to let me.";
    case "advice":
      return "Good. I will leave it with you.";
  }
}
