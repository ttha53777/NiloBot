import type { CompanyId, Message, ModelUsage } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import {
  priceOf,
  type ModelRoute,
  type ModelServer,
  type ModelServerOptions,
} from "@nilobot/inference";
import { defineWorkflow } from "@nilobot/runtime";
import { createRunStore, readHistory } from "../loop/conversation.js";
import { createLiveFeed, type LiveFeed } from "../loop/live.js";
import { FAILED, OUT_OF_TIME, OVER_CAP, PAUSED, say, type AgentRunInput } from "../loop/run.js";
import type { HermesClient, HermesEvent, HermesRun } from "./client.js";

export interface HermesOptions {
  db: Db;
  hermes: HermesClient;
  /** The model behind Hermes, to work out what a run cost. */
  routeFor: ModelServerOptions["routeFor"];
  refusedSince: ModelServer["refusedSince"];
  /** What the company has to work with, see `describeSituation`. */
  situation: (companyId: CompanyId) => Promise<string>;
  maxMs?: number;
}

const CUT_OFF =
  "I was interrupted and did not finish this. Some of it may already be done. Ask me to continue if you like.";

/** Hermes is told to wrap up before this, see `run_budget_seconds` in config/hermes/office/config.yaml. */
const DEFAULT_MAX_MS = 15 * 60_000;
/** How long a run gets to wind down after it was told to stop. */
const STOPPING_MS = 60_000;
const CHECK_EVERY_MS = 1_000;
/** How often in a row Hermes may fail to answer, for example while its container restarts. */
const MAX_MISSES = 120;

type Outcome = { text: string; run?: HermesRun } | { text: string; failure: string };

/**
 * Hands a conversation to the company's Hermes and saves its answer. Hermes remembers the
 * conversation itself, so it only gets what the owner said since its last reply.
 *
 * Runs in progress survive deploys, so keep the order of steps the same, or register a new
 * workflow name (ADR-0005).
 */
export function createHermesRun(options: HermesOptions) {
  const { db, hermes, routeFor, refusedSince, situation, maxMs = DEFAULT_MAX_MS } = options;

  return defineWorkflow("hermes-run", async (ctx, { threadId, messageId }: AgentRunInput) => {
    const { companyId } = ctx;
    const thread = { companyId, threadId };
    const store = createRunStore(db, thread);
    const runId = await ctx.step("begin", () => store.begin(messageId), {
      maxAttempts: 10, // If this gives up, the message would never be answered.
    });

    const answer = (key: string, hermesRunId: string, deadline: number, cancelled: AbortSignal) =>
      withFeed(async (feed): Promise<{ ended: boolean }> => {
        if (await store.findMessage(key)) return { ended: !(await store.isRunning(runId)) };
        const started = Date.now();
        let firstOutputMs = 0;
        const watching = new AbortController();
        const show = showActivity(feed);
        feed.send({ type: "thinking" });
        // Only for showing progress, so losing the connection does not matter.
        void hermes
          .follow(
            hermesRunId,
            (event) => {
              if (event.event === "message.delta") firstOutputMs ||= Date.now() - started;
              show(event);
            },
            watching.signal,
          )
          .catch(() => undefined);

        let outcome: Outcome;
        try {
          outcome = await waitForEnd(hermes, hermesRunId, deadline, cancelled);
        } finally {
          watching.abort();
        }
        const refused = refusedSince(companyId, started);
        if (refused) outcome = { text: refused === "paused" ? PAUSED : OVER_CAP, failure: refused };
        if ("failure" in outcome) {
          console.error(`Hermes run ${runId} failed: ${outcome.failure}`);
          const { text, failure } = outcome;
          await store.saveReply(runId, { key, content: say(text), mustEnd: true, failure });
          return { ended: true };
        }
        const totalMs = Date.now() - started;
        const times = { firstOutputMs: firstOutputMs || totalMs, totalMs };
        const reply = { key, content: say(outcome.text), mustEnd: false };
        const usage = usageOf(outcome.run, await routeFor(companyId), times);
        return { ended: await store.saveReply(runId, { ...reply, usage }) };
      });

    try {
      for (let turn = 1; ; turn++) {
        const key = `${runId}:${turn}`;
        // A step of its own: a repeated `start` must send exactly the same text.
        const deadline = await ctx.step("read", async () => {
          await store.load(runId);
          return Date.now() + maxMs;
        });
        const hermesRunId = await ctx.step(
          "start",
          async () => {
            const input = unanswered(await readHistory(db, thread));
            // If this changed since a failed attempt that did arrive, Hermes refuses the repeat, and
            // the owner is told that it did not work.
            const instructions = await situation(companyId);
            return hermes.start({ key, sessionId: threadId, input, instructions });
          },
          { maxAttempts: 8 }, // About two minutes, enough for the container to restart.
        );
        const { ended } = await ctx.step("answer", ({ signal }) =>
          answer(key, hermesRunId, deadline, signal),
        );
        if (ended) break;
      }
    } catch (error) {
      console.error(`Hermes run ${runId} failed:`, error);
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

    async function withFeed<T>(work: (feed: LiveFeed) => Promise<T>) {
      const feed = createLiveFeed(db, threadId);
      try {
        return await work(feed);
      } finally {
        await feed.flush();
      }
    }
  });
}

/** Waits for a run to end, and tells it to stop at the deadline. */
export async function waitForEnd(
  hermes: HermesClient,
  runId: string,
  deadline: number,
  cancelled: AbortSignal,
): Promise<Outcome> {
  let misses = 0;
  let stopping = false;
  for (;;) {
    cancelled.throwIfAborted();
    try {
      const run = await hermes.find(runId);
      misses = 0;
      if (!run) return { text: CUT_OFF, failure: "Hermes no longer knows the run" };
      switch (run.status) {
        case "completed": {
          const text = run.output?.trim();
          return text ? { text, run } : { text: FAILED, failure: "The reply was empty" };
        }
        case "failed":
          return { text: FAILED, failure: run.error ?? "Hermes failed" };
        case "cancelled":
        case "interrupted":
          return stopping
            ? { text: OUT_OF_TIME, failure: "Out of time" }
            : { text: CUT_OFF, failure: "Cut off" };
        case "unknown":
          // It may have done part of the work, so it must not simply run again.
          await hermes.releaseLost(runId, run);
          return { text: CUT_OFF, failure: "Hermes restarted during the run" };
      }
      await hermes.answerForNobody(runId, run);
      if (Date.now() > deadline + STOPPING_MS) {
        return { text: OUT_OF_TIME, failure: "Out of time, and it did not stop" };
      }
      if (Date.now() > deadline && !stopping) {
        await hermes.stop(runId);
        stopping = true;
      }
    } catch (error) {
      if (++misses >= MAX_MISSES) throw error;
    }
    await new Promise((resolve) => setTimeout(resolve, CHECK_EVERY_MS));
  }
}

/** What the owner said since the last reply. */
function unanswered(history: Message[]): string {
  const since = history.slice(history.findLastIndex(({ role }) => role === "assistant") + 1);
  return since.flatMap((message) => (message.role === "user" ? [message.text] : [])).join("\n\n");
}

/**
 * Shows what Hermes is doing, each thing once in a row. Not its words: it thinks out loud between
 * steps, and only the saved reply is meant for the owner.
 */
function showActivity(feed: LiveFeed): (event: HermesEvent) => void {
  let last = "";
  return ({ event, tool = "" }) => {
    if (event !== "tool.started") return;
    const activity = activityOf(tool);
    if (activity !== last) feed.send({ type: "working", activity });
    last = activity;
  };
}

/** What the owner sees, so no names of tools. */
function activityOf(tool: string): string {
  if (tool.startsWith("web_")) return "Searching the web";
  if (tool.startsWith("browser")) return "Looking at a website";
  if (/^(read_file|search_files|session_search)$/.test(tool)) return "Looking things up";
  if (/^(memory|skill)/.test(tool)) return "Checking my notes";
  return "Working on it";
}

/** The spending cap uses the exact cost. This is an upper limit, for the run's own record. */
function usageOf(
  run: HermesRun | undefined,
  route: ModelRoute,
  times: Pick<ModelUsage, "firstOutputMs" | "totalMs">,
): ModelUsage {
  const { input_tokens = 0, output_tokens = 0, cache_read_tokens = 0 } = run?.usage ?? {};
  return {
    model: route.model,
    inputTokens: input_tokens,
    cachedInputTokens: cache_read_tokens,
    outputTokens: output_tokens,
    costMicros: priceOf(route, input_tokens, output_tokens),
    ...times,
  };
}
