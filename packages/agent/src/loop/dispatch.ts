import type { CompanyId } from "@nilobot/core";
import { listen, type Db } from "@nilobot/db";
import type { Runtime, Workflow } from "@nilobot/runtime";
import { INBOX_CHANNEL } from "./conversation.js";
import type { AgentRunInput } from "./run.js";

/** A notification can get lost, so look anyway from time to time. */
const POLL_MS = 5_000;

/** Starts a run for every conversation that has a message waiting and nobody working on it. */
export async function startDispatcher({
  db,
  databaseUrl,
  runtime,
  agentRun,
  hermes,
}: {
  db: Db;
  databaseUrl: string;
  runtime: Runtime;
  agentRun: Workflow<AgentRunInput, unknown>;
  /** The company that has a Hermes. Everyone else gets our own agent (ADR-0012). */
  hermes?: { companyId: CompanyId; run: Workflow<AgentRunInput, unknown> } | undefined;
}): Promise<{ stop(): Promise<void> }> {
  const dispatch = async () => {
    for (const { messageId: id, threadId, companyId } of await db.waitingMessages()) {
      // The oldest message names the run, so asking twice still starts only one.
      const workflow = hermes?.companyId === companyId ? hermes.run : agentRun;
      await runtime.start(workflow, { companyId, key: id, input: { threadId, messageId: id } });
    }
  };

  let stopped = false;
  let again = false;
  let working: Promise<void> | undefined;
  const wake = () => {
    again = true;
    working ??= (async () => {
      while (again && !stopped) {
        again = false;
        await dispatch().catch((error: unknown) =>
          console.error("Could not start waiting work:", error),
        );
      }
      working = undefined;
    })();
  };

  const inbox = await listen(databaseUrl, INBOX_CHANNEL, wake);
  const timer = setInterval(wake, POLL_MS);
  wake();
  return {
    async stop() {
      stopped = true;
      clearInterval(timer);
      await inbox.close();
      await working;
    },
  };
}
