import type { CompanyId } from "@nilobot/core";
import { listen, type Db } from "@nilobot/db";
import type { Runtime, Workflow } from "@nilobot/runtime";
import { sql } from "drizzle-orm";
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
    const { rows } = await db.execute<{ id: string; thread_id: string; company_id: CompanyId }>(sql`
      select distinct on (m.thread_id) m.id, m.thread_id, m.company_id
      from agent_messages m
      where m.position is null and not exists (
        select 1 from agent_runs r where r.thread_id = m.thread_id and r.status = 'running'
      )
      order by m.thread_id, m.arrival`);
    for (const { id, thread_id: threadId, company_id: companyId } of rows) {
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
