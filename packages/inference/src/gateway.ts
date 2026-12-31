import { randomUUID } from "node:crypto";
import type { CompanyId, Message, ModelUsage } from "@nilobot/core";
import type { Budget } from "@nilobot/policy";
import { ModelError, type ModelAdapter, type ModelRoute, type ToolSpec } from "./adapter.js";
import { chatCompletions, estimateTokens } from "./chat-completions.js";

/** What kind of thinking is needed. `reasoning` runs the agent; `fast` is for simple chores. */
export type TaskClass = "reasoning" | "fast";

export type ModelRoutes = Record<TaskClass, ModelRoute>;

export interface InferenceRequest {
  companyId: CompanyId;
  /** The run it is for, so we know what a task cost. */
  runId?: string;
  task: TaskClass;
  messages: Message[];
  tools?: ToolSpec[];
  maxOutputTokens: number;
  signal: AbortSignal;
  /** Called with each new piece of text. A retry starts the text over. */
  onText?: (text: string) => void;
}

export type InferenceResult =
  | {
      status: "ok";
      message: Extract<Message, { role: "assistant" }>;
      usage: ModelUsage;
    }
  | { status: "over-cap" }
  /** The owner switched NiloBot off. */
  | { status: "paused" }
  /** Trying again would not help. The reason is for us, not for the owner. */
  | { status: "failed"; reason: string };

export interface Inference {
  /**
   * Makes one attempt and charges it to the company. Throws when trying again might help, so
   * call it inside a durable step and let the step retry.
   */
  run(request: InferenceRequest): Promise<InferenceResult>;
  /** How much conversation fits, in tokens as `estimateTokens` counts them. */
  contextTokens(task: TaskClass): number;
}

export function createInference({
  budget,
  routes,
  adapter = chatCompletions,
}: {
  budget: Budget;
  routes: ModelRoutes;
  adapter?: ModelAdapter;
}): Inference {
  return {
    contextTokens: (task) => routes[task].contextTokens,

    async run({ companyId, runId, task, messages, tools = [], maxOutputTokens, signal, onText }) {
      const route = routes[task];
      const inputTokens = estimateTokens([messages, tools]);
      // Some local servers cut off what does not fit without saying so.
      if (inputTokens + maxOutputTokens > route.contextTokens) {
        return { status: "failed", reason: `Too long for ${route.model}: ${inputTokens} tokens` };
      }

      // Every attempt can be charged, so every attempt needs its own key. After a crash the
      // old reservation keeps counting, because that money may have been spent.
      const charge = { companyId, key: `inference:${randomUUID()}` };
      const reservation = await budget.reserve({
        ...charge,
        purpose: `inference:${task}`,
        runId,
        maxMicros: priceOf(route, inputTokens, maxOutputTokens),
      });
      if (reservation.status === "over-cap") return { status: "over-cap" };
      if (reservation.status === "paused") return { status: "paused" };

      const started = performance.now();
      try {
        const reply = await adapter({ route, messages, tools, maxOutputTokens, signal, onText });
        const costMicros =
          reply.cost === null
            ? priceOf(route, reply.inputTokens, reply.outputTokens)
            : Math.ceil(reply.cost * 1_000_000);
        await budget.settle(charge, costMicros);
        const { text, toolCalls, modelNotes } = reply;
        return {
          status: "ok",
          message: {
            role: "assistant",
            text,
            toolCalls,
            ...(modelNotes !== undefined && {
              modelNotes: { model: route.model, value: modelNotes },
            }),
          },
          usage: {
            model: route.model,
            inputTokens: reply.inputTokens,
            cachedInputTokens: reply.cachedInputTokens,
            outputTokens: reply.outputTokens,
            costMicros,
            firstOutputMs: Math.round(reply.firstOutputMs),
            totalMs: Math.round(performance.now() - started),
          },
        };
      } catch (error) {
        if (!(error instanceof ModelError)) throw error;
        if (!error.maybeCharged) await budget.release(charge);
        if (error.retryable) throw error;
        return { status: "failed", reason: error.message };
      }
    },
  };
}

/** Dollars per million tokens is the same number as millionths of a dollar per token. */
export const priceOf = ({ maxPrice }: ModelRoute, input: number, output: number) =>
  Math.ceil(input * maxPrice.input + output * maxPrice.output);
