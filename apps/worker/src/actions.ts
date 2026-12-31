// How NiloBot does what the owner said yes to. Only the policy gate calls these (ADR-0013).
import { createRepeatingWork } from "@nilobot/agent";
import {
  createDemoOutbox,
  NotConnectedError,
  McpError,
  ReconnectError,
  type VendorApps,
} from "@nilobot/capabilities";
import type { Db } from "@nilobot/db";
import { NotDone, type ActionHandlers } from "@nilobot/policy";
import { openApps } from "./apps.js";

type EmailHandler = ActionHandlers["email_draft"];

/** `isMadeUp` is for the made-up restaurant only: its emails go to an outbox of our own. */
export function actionHandlers(
  db: Db,
  { env, isMadeUp }: { env: NodeJS.ProcessEnv; isMadeUp: boolean },
): ActionHandlers {
  const repeat = repeatHandler(db);
  if (isMadeUp) return { email_draft: outboxHandler(db), repeat };
  const canConnect = Boolean(env["ENCRYPTION_KEY"] && env["GOOGLE_CLIENT_ID"]);
  return { email_draft: gmailHandler(canConnect ? openApps(db, env).vendors : null), repeat };
}

/** Only switches it on. Everything it finds waits for a yes of its own. */
function repeatHandler(db: Db): ActionHandlers["repeat"] {
  const repeating = createRepeatingWork(db);
  return {
    missing: () => Promise.resolve(null),
    async perform(companyId, { work }) {
      return { where: "repeating_work", id: await repeating.start(companyId, work) };
    },
  };
}

function outboxHandler(db: Db): EmailHandler {
  const outbox = createDemoOutbox(db);
  return {
    missing: () => Promise.resolve(null),
    async perform(companyId, action, key) {
      return { where: "outbox", id: (await outbox.save(companyId, key, action)).id };
    },
  };
}

/** `google` is null when this installation cannot connect Gmail at all. */
export function gmailHandler(
  google: Pick<VendorApps, "canDraftEmail" | "draftEmail"> | null,
): EmailHandler {
  return {
    async missing(companyId) {
      if (await google?.canDraftEmail(companyId)) return null;
      return "I need your Gmail to save this as a draft. Connect it, again if you did before, and then say yes.";
    },
    async perform(companyId, action) {
      if (!google) throw new NotDone("Gmail is not connected");
      try {
        return { where: "gmail", id: (await google.draftEmail(companyId, action)).id };
      } catch (error) {
        if (wasRefused(error)) throw new NotDone("Gmail refused the draft", { cause: error });
        throw error;
      }
    },
  };
}

/** Turned away before anything was made. A timeout, a server error or a failed tool is not that. */
function wasRefused(error: unknown): boolean {
  if (error instanceof NotConnectedError || error instanceof ReconnectError) return true;
  if (!(error instanceof McpError) || error.status === null) return false;
  return error.status >= 400 && error.status < 500 && error.status !== 408;
}
