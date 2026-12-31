import { randomUUID } from "node:crypto";
import type { CompanyId, Message, ModelUsage } from "@nilobot/core";
import { agentMessages, agentRuns, agentThreads, notify, type Db, type Tx } from "@nilobot/db";
import { and, asc, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

export interface ThreadRef {
  companyId: CompanyId;
  threadId: string;
}

/** Tells the worker that a message is waiting. */
export const INBOX_CHANNEL = "agent_inbox";
/** Older messages are not even loaded. The context keeps far fewer. */
const MAX_HISTORY = 500;

/**
 * Starting one with the same `id` again returns it. With `emailsOnlyTo`, emails suggested in it may
 * go to nobody else.
 */
export async function startThread(
  db: Db,
  companyId: CompanyId,
  id: string = randomUUID(),
  { emailsOnlyTo }: { emailsOnlyTo?: string } = {},
): Promise<ThreadRef> {
  await db.forCompany(companyId, (tx) =>
    tx.insert(agentThreads).values({ id, companyId, emailsOnlyTo }).onConflictDoNothing(),
  );
  return { companyId, threadId: id };
}

/**
 * Leaves a message for the agent. This is the only way to give it work, whether it comes from
 * the command line, a chat app or a schedule. It can be sent at any time, also while the agent
 * is working. Repeating a `key` has no effect, so a webhook may deliver twice.
 */
export async function postMessage(
  db: Db,
  thread: ThreadRef,
  text: string,
  { key = randomUUID() }: { key?: string } = {},
): Promise<void> {
  await db.forCompany(thread.companyId, async (tx) => {
    await lockThread(tx, thread);
    await tx
      .insert(agentMessages)
      .values({ ...thread, key: `inbox:${key}`, content: storable({ role: "user", text }) })
      .onConflictDoNothing();
    await notify(tx, INBOX_CHANNEL, null);
  });
}

/**
 * Deletes every conversation in which the agent used one of these tools. Their results are in it,
 * so this is how what came from a disconnected app is forgotten.
 */
export async function forgetConversationsThatUsed(
  db: Db,
  companyId: CompanyId,
  toolNames: string[],
): Promise<number> {
  const names = sql.join(
    toolNames.map((name) => sql`${name}`),
    sql`, `,
  );
  const deleted = await db.forCompany(companyId, (tx) =>
    tx.execute(sql`
      delete from agent_threads t where t.company_id = ${companyId} and exists (
        select 1 from agent_messages m,
          jsonb_array_elements(coalesce(m.content -> 'toolCalls', '[]'::jsonb)) call
        where m.thread_id = t.id and call ->> 'name' in (${names})
      )`),
  );
  return deleted.rowCount ?? 0;
}

/**
 * The run that is going on, for requests that do not say which run they belong to. Null when there
 * is none, or more than one.
 */
export async function onlyRunningRun(db: Db, companyId: CompanyId): Promise<string | null> {
  const running = await db.forCompany(companyId, (tx) =>
    tx
      .select({ id: agentRuns.id })
      .from(agentRuns)
      .where(and(eq(agentRuns.companyId, companyId), eq(agentRuns.status, "running")))
      .limit(2),
  );
  return running.length === 1 ? running[0]!.id : null;
}

/** The conversation as the agent has seen it, oldest first. */
export function readHistory(db: Db, thread: ThreadRef): Promise<Message[]> {
  return db.forCompany(thread.companyId, (tx) => historyIn(tx, thread));
}

async function historyIn(tx: Tx, thread: ThreadRef): Promise<Message[]> {
  const rows = await tx
    .select({ content: agentMessages.content })
    .from(agentMessages)
    .where(and(inThread(thread), isNotNull(agentMessages.position)))
    .orderBy(desc(agentMessages.position))
    .limit(MAX_HISTORY);
  return rows.map(({ content }) => content).reverse();
}

/** What one run reads and writes. Every method may safely be repeated. */
export function createRunStore(db: Db, thread: ThreadRef) {
  const { companyId } = thread;
  const thisRun = (runId: string) =>
    and(eq(agentRuns.companyId, companyId), eq(agentRuns.id, runId));

  return {
    /** Starts a run for a waiting message. Returns the existing run if it already has one. */
    begin: (messageId: string): Promise<string> =>
      db.forCompany(companyId, async (tx) => {
        await lockThread(tx, thread);
        const [message] = await tx
          .select({ runId: agentMessages.runId })
          .from(agentMessages)
          .where(and(inThread(thread), eq(agentMessages.id, messageId)));
        if (!message) throw new Error("Message not found");
        if (message.runId) return message.runId;
        const [run] = await tx.insert(agentRuns).values(thread).returning({ id: agentRuns.id });
        await readWaiting(tx, thread, run!.id);
        return run!.id;
      }),

    /** Reads new messages, and returns everything needed to decide what to do next. */
    load: (runId: string) =>
      db.forCompany(companyId, async (tx) => {
        await lockThread(tx, thread);
        const [run] = await tx
          .select({
            status: agentRuns.status,
            costMicros: agentRuns.costMicros,
            createdAt: agentRuns.createdAt,
          })
          .from(agentRuns)
          .where(thisRun(runId));
        if (!run) throw new Error("Run not found");
        if (run.status === "running") await readWaiting(tx, thread, runId);
        return { run, history: await historyIn(tx, thread) };
      }),

    async findMessage(key: string): Promise<Message | null> {
      const [message] = await db.forCompany(companyId, (tx) =>
        tx
          .select({ content: agentMessages.content })
          .from(agentMessages)
          .where(and(inThread(thread), eq(agentMessages.key, key))),
      );
      return message?.content ?? null;
    },

    async isRunning(runId: string): Promise<boolean> {
      const [run] = await db.forCompany(companyId, (tx) =>
        tx.select({ status: agentRuns.status }).from(agentRuns).where(thisRun(runId)),
      );
      return run?.status === "running";
    },

    async saveToolResult(runId: string, key: string, callId: string, text: string) {
      await db.forCompany(companyId, async (tx) => {
        await lockThread(tx, thread);
        await append(tx, thread, { runId, key, content: { role: "tool", callId, text } });
      });
    },

    /**
     * Saves the agent's reply. The run ends if `mustEnd`, or if the reply asks for no tools and
     * no message arrived in the meantime. Returns whether it ended.
     */
    saveReply: (
      runId: string,
      reply: {
        key: string;
        content: Extract<Message, { role: "assistant" }>;
        usage?: ModelUsage;
        mustEnd: boolean;
        failure?: string;
      },
    ): Promise<boolean> =>
      db.forCompany(companyId, async (tx) => {
        await lockThread(tx, thread);
        const { key, content, usage, mustEnd, failure } = reply;
        await append(tx, thread, { runId, key, content, ...(usage && { usage }) });
        const ended =
          mustEnd || (content.toolCalls.length === 0 && !(await hasWaiting(tx, thread)));
        await tx
          .update(agentRuns)
          .set({
            costMicros: sql`${agentRuns.costMicros} + ${usage?.costMicros ?? 0}`,
            ...(ended && {
              status: failure ? ("failed" as const) : ("done" as const),
              failure: failure ?? null,
              finishedAt: sql`now()`,
            }),
          })
          .where(and(thisRun(runId), eq(agentRuns.status, "running")));
        // Messages that arrived during a run that had to end need a new one.
        if (ended) await notify(tx, INBOX_CHANNEL, null);
        return ended;
      }),
  };
}

export type RunStore = ReturnType<typeof createRunStore>;

const inThread = ({ companyId, threadId }: ThreadRef) =>
  and(eq(agentMessages.companyId, companyId), eq(agentMessages.threadId, threadId));
const isWaiting = isNull(agentMessages.position);

/** Makes changes to one conversation take turns. */
async function lockThread(tx: Tx, { companyId, threadId }: ThreadRef): Promise<void> {
  const [thread] = await tx
    .select({ id: agentThreads.id })
    .from(agentThreads)
    .where(and(eq(agentThreads.companyId, companyId), eq(agentThreads.id, threadId)))
    .for("update");
  if (!thread) throw new Error("Conversation not found");
}

async function nextPosition(tx: Tx, thread: ThreadRef): Promise<number> {
  const [last] = await tx
    .select({ position: agentMessages.position })
    .from(agentMessages)
    .where(and(inThread(thread), isNotNull(agentMessages.position)))
    .orderBy(desc(agentMessages.position))
    .limit(1);
  return (last?.position ?? 0) + 1;
}

async function append(
  tx: Tx,
  thread: ThreadRef,
  message: { runId: string; key: string; content: Message; usage?: ModelUsage },
): Promise<void> {
  const position = await nextPosition(tx, thread);
  await tx
    .insert(agentMessages)
    .values({ ...thread, ...message, content: storable(message.content), position })
    .onConflictDoNothing({ target: [agentMessages.threadId, agentMessages.key] });
}

async function hasWaiting(tx: Tx, thread: ThreadRef): Promise<boolean> {
  const [waiting] = await tx
    .select({ id: agentMessages.id })
    .from(agentMessages)
    .where(and(inThread(thread), isWaiting))
    .limit(1);
  return waiting !== undefined;
}

async function readWaiting(tx: Tx, thread: ThreadRef, runId: string): Promise<void> {
  const waiting = await tx
    .select({ id: agentMessages.id })
    .from(agentMessages)
    .where(and(inThread(thread), isWaiting))
    .orderBy(asc(agentMessages.arrival));
  let position = waiting.length > 0 ? await nextPosition(tx, thread) : 0;
  for (const { id } of waiting) {
    await tx
      .update(agentMessages)
      .set({ runId, position: position++ })
      .where(eq(agentMessages.id, id));
  }
}

/** Postgres cannot store two things that web pages and models sometimes produce. */
function storable(message: Message): Message {
  const clean = (value: unknown): unknown => {
    if (typeof value === "string") return value.replaceAll("\0", "").toWellFormed();
    if (Array.isArray(value)) return value.map(clean);
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clean(item)]));
    }
    return value;
  };
  return clean(message) as Message;
}
