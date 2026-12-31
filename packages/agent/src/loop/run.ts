import type { CompanyId, Message } from "@nilobot/core";
import { companies, type Db } from "@nilobot/db";
import type { Inference } from "@nilobot/inference";
import type { Memory } from "@nilobot/memory";
import { defineWorkflow } from "@nilobot/runtime";
import { eq } from "drizzle-orm";
import type { Toolbox } from "../tools/tool.js";
import { buildContext } from "./context.js";
import { createRunStore, readHistory } from "./conversation.js";
import { createLiveFeed } from "./live.js";

export interface RunLimits {
  /** How often the model may be asked. */
  maxTurns: number;
  maxCostMicros: number;
  maxMs: number;
}

export interface AgentOptions {
  db: Db;
  inference: Inference;
  memory: Memory;
  toolbox: Toolbox;
  /** What the company has to work with, see `describeSituation`. */
  situation: (companyId: CompanyId) => Promise<string>;
  limits?: Partial<RunLimits>;
}

/** Past a limit the agent gets one last turn to report, so it can go slightly over. */
const DEFAULT_LIMITS: RunLimits = { maxTurns: 20, maxCostMicros: 500_000, maxMs: 10 * 60_000 };
const MAX_OUTPUT_TOKENS = 8_000;
/** More fits in most models, but costs more and makes them less precise. */
const MAX_CONTEXT_TOKENS = 100_000;
const MODEL_TIMEOUT_MS = 180_000;

export const OVER_CAP =
  "I have reached this month's spending limit, so I stopped here. I can continue when the limit is raised or when the new month starts.";
export const PAUSED =
  "I am paused, so I stopped here. Switch me on again, and then ask me once more.";
export const FAILED =
  "Something went wrong on my side and I could not finish this. Please try again.";
export const OUT_OF_TIME =
  "I ran out of time before I could finish this. Ask me to continue if you like.";

export interface AgentRunInput {
  threadId: string;
  /** The waiting message that caused this run. */
  messageId: string;
}

/** What the workflow has to know. The conversation itself stays in our own tables. */
type Turn = { ended: true } | { ended: false; tools: { readOnly: boolean }[] };

/**
 * The agent: ask the model what to do, do it, and repeat until it answers.
 *
 * Each model call and each tool call is a durable step. A step first looks for its own saved
 * result, so after a crash nothing that was finished is done or paid for again.
 *
 * Runs in progress survive deploys, so keep the order of steps the same, or register a new
 * workflow name (ADR-0005). Instructions, tools and models may change freely.
 */
export function createAgentRun({
  db,
  inference,
  memory,
  toolbox,
  situation,
  limits,
}: AgentOptions) {
  const { maxTurns, maxCostMicros, maxMs } = { ...DEFAULT_LIMITS, ...limits };

  return defineWorkflow("agent-run", async (ctx, { threadId, messageId }: AgentRunInput) => {
    const { companyId } = ctx;
    const store = createRunStore(db, { companyId, threadId });
    const runId = await ctx.step("begin", () => store.begin(messageId), {
      maxAttempts: 10, // If this gives up, the message would never be answered.
    });
    const replyKey = (turn: number) => `${runId}:${turn}`;

    const think = (turn: number, cancelled: AbortSignal) =>
      withFeed(async (feed): Promise<Turn> => {
        const saved = await store.findMessage(replyKey(turn));
        if (saved) return (await store.isRunning(runId)) ? toTurn(saved) : { ended: true };

        const { run, history } = await store.load(runId);
        const wrapUp =
          turn >= maxTurns ||
          run.costMicros >= maxCostMicros ||
          Date.now() - run.createdAt.getTime() >= maxMs;
        const room = inference.contextTokens("reasoning");
        const maxOutputTokens = Math.min(MAX_OUTPUT_TOKENS, Math.floor(room / 4));
        const tools = await toolbox.specs({ companyId, history });
        const toolRoom = Math.ceil(JSON.stringify(tools).length / 2);
        const [company] = await db.forCompany(companyId, (tx) =>
          tx.select().from(companies).where(eq(companies.id, companyId)),
        );
        const messages = buildContext({
          company: company!,
          facts: await memory.facts(companyId),
          situation: await situation(companyId),
          history,
          now: new Date(),
          maxTokens: Math.min(MAX_CONTEXT_TOKENS, room - maxOutputTokens - toolRoom),
          wrapUp,
        });

        feed.send({ type: "thinking" });
        const result = await inference.run({
          companyId,
          runId,
          task: "reasoning",
          messages,
          tools, // Also when wrapping up: providers want them if history has calls.
          maxOutputTokens,
          signal: AbortSignal.any([cancelled, AbortSignal.timeout(MODEL_TIMEOUT_MS)]),
          onText: (text) => feed.send({ type: "text", text }),
        });
        if (result.status !== "ok") {
          const isFailure = result.status === "failed";
          if (isFailure) console.error(`Agent run ${runId} failed: ${result.reason}`);
          await store.saveReply(runId, {
            key: replyKey(turn),
            content: say(isFailure ? FAILED : result.status === "paused" ? PAUSED : OVER_CAP),
            mustEnd: true,
            failure: isFailure ? result.reason : result.status,
          });
          return { ended: true };
        }
        const { message, usage } = result;
        const ignoresLimit = wrapUp && message.toolCalls.length > 0;
        const answer = ignoresLimit ? say(message.text.trim() || OUT_OF_TIME) : message;
        const content =
          answer.toolCalls.length === 0
            ? { ...answer, text: toolbox.announce(answer.text, history) }
            : answer;
        const reply = { key: replyKey(turn), content, usage, mustEnd: wrapUp };
        return (await store.saveReply(runId, reply)) ? { ended: true } : toTurn(content);
      });

    const callTool = (turn: number, index: number, idempotencyKey: string, signal: AbortSignal) =>
      withFeed(async (feed) => {
        const key = `${replyKey(turn)}:${index}`;
        if (await store.findMessage(key)) return;
        const reply = await store.findMessage(replyKey(turn));
        const call = reply?.role === "assistant" ? reply.toolCalls[index] : undefined;
        if (!call) throw new Error("Tool call not found");
        const tool = toolbox.find(call.name);
        if (tool) feed.send({ type: "working", activity: tool.activity });
        // A model can name a tool it was not given. It must not work.
        // Not store.load: it would also read new messages, between a call and its result.
        const history = await readHistory(db, { companyId, threadId });
        const text =
          !tool || (await toolbox.offers(call.name, { companyId, history }))
            ? await toolbox.call(call, { companyId, runId, idempotencyKey, signal })
            : `Error: ${call.name} is not open. Open the task it belongs to first.`;
        await store.saveToolResult(runId, key, call.id, text);
      });

    try {
      for (let turn = 1; ; turn++) {
        const next = await ctx.step("think", ({ signal }) => think(turn, signal), {
          maxAttempts: 4,
        });
        if (next.ended) break;
        const start = (index: number) =>
          ctx.step("tool", ({ idempotencyKey, signal }) =>
            callTool(turn, index, idempotencyKey, signal),
          );
        for (const group of groupCalls(next.tools)) {
          // Waits for all of them, so none is still running when the run moves on or fails.
          const results = await Promise.allSettled(group.map(start));
          const failed = results.find((result) => result.status === "rejected");
          if (failed) throw failed.reason;
        }
      }
    } catch (error) {
      console.error(`Agent run ${runId} failed:`, error);
      await ctx.step("give-up", () =>
        store.saveReply(runId, {
          key: `${runId}:failed`,
          content: say(FAILED),
          mustEnd: true,
          failure: String(error).slice(0, 500),
        }),
      );
    }
    await ctx.step("announce", () =>
      withFeed((feed) => Promise.resolve(feed.send({ type: "finished", runId }))),
    );

    async function withFeed<T>(work: (feed: ReturnType<typeof createLiveFeed>) => Promise<T>) {
      const feed = createLiveFeed(db, threadId);
      try {
        return await work(feed);
      } finally {
        await feed.flush();
      }
    }
  });

  function toTurn(reply: Message): Turn {
    const calls = reply.role === "assistant" ? reply.toolCalls : [];
    const readOnly = (name: string) => toolbox.find(name)?.effect === "read";
    return { ended: false, tools: calls.map(({ name }) => ({ readOnly: readOnly(name) })) };
  }
}

export const say = (text: string) => ({ role: "assistant" as const, text, toolCalls: [] });

/** Reads next to each other run at the same time. Everything else runs alone, in order. */
export function groupCalls(calls: { readOnly: boolean }[]): number[][] {
  const groups: number[][] = [];
  calls.forEach(({ readOnly }, index) => {
    if (readOnly && index > 0 && calls[index - 1]!.readOnly) groups.at(-1)!.push(index);
    else groups.push([index]);
  });
  return groups;
}
