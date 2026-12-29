import type { CompanyId, Message, ToolCall } from "@nilobot/core";
import type { ToolSpec } from "@nilobot/inference";
import { z } from "zod";

/**
 * What using a tool does:
 * - `read` changes nothing, so several can run at the same time.
 * - `internal` changes only NiloBot's own records.
 * - `external` changes something outside NiloBot, such as sending an email.
 */
export type ToolEffect = "read" | "internal" | "external";

export interface ToolContext {
  companyId: CompanyId;
  /** The run it belongs to, if we know. */
  runId?: string;
  /** The same if the call runs again after a crash. */
  idempotencyKey: string;
  /** Aborts when the tool runs out of time or the run is cancelled. */
  signal: AbortSignal;
}

/** What decides whether a tool is offered right now. */
export interface Situation {
  companyId: CompanyId;
  history: Message[];
}

export interface Tool<Input = unknown> {
  name: string;
  /** Tells the model what it does and when to use it. */
  description: string;
  input: z.ZodType<Input>;
  effect: ToolEffect;
  /** What the owner sees while it runs, such as "Reading your website". */
  activity: string;
  /**
   * One sentence for the owner after the tool worked. We add it to the reply ourselves, because a model
   * sometimes says that it did something it did not do.
   */
  tellOwner?: string;
  /** Leave out for tools that are always offered. */
  available?(situation: Situation): boolean | Promise<boolean>;
  /** Default 30 seconds. */
  timeoutMs?: number;
  /** The result goes to the model as JSON, or as it is when it is text. */
  run(input: Input, context: ToolContext): Promise<unknown>;
}

/** A problem the model can do something about. Only these messages reach the model. */
export class ToolError extends Error {
  override name = "ToolError";
}

/** Checks the types of one tool, then forgets them so different tools fit in one list. */
export const defineTool = <Input>(tool: Tool<Input>): Tool => tool;

export interface Toolbox {
  /** The tools to offer now. */
  specs(situation: Situation): Promise<ToolSpec[]>;
  /** False for a tool that exists but was not offered. */
  offers(name: string, situation: Situation): Promise<boolean>;
  /** Null for a name the model made up. */
  find(name: string): Tool | null;
  /** Never throws because of the tool or the model: what went wrong is told to the model. */
  call(call: ToolCall, context: ToolContext): Promise<string>;
  /**
   * The reply as the owner gets it: with `tellOwner` of every tool that worked since the last reply, and
   * without any that did not. `history` is everything before this reply.
   */
  announce(reply: string, history: Message[]): string;
}

const DEFAULT_TIMEOUT_MS = 30_000;
/** About 7,000 tokens. */
const MAX_RESULT = 24_000;

/** Every tool call goes through here, so this is where the policy gate and audit log belong. */
export function createToolbox(tools: Tool[]): Toolbox {
  const byName = new Map<string, Tool>();
  for (const tool of tools) {
    if (byName.has(tool.name)) throw new Error(`Duplicate tool: ${tool.name}`);
    if (tool.effect === "external") {
      throw new Error(
        `${tool.name} changes something outside NiloBot, which needs the policy gate`,
      );
    }
    byName.set(tool.name, tool);
  }
  const find = (name: string) => byName.get(name) ?? null;

  const offered = async (tool: Tool, situation: Situation) =>
    (await tool.available?.(situation)) ?? true;
  const spec = ({ name, description, input }: Tool) => {
    return { name, description, parameters: z.toJSONSchema(input, { io: "input" }) };
  };

  return {
    async specs(situation) {
      const yes = await Promise.all(tools.map((tool) => offered(tool, situation)));
      return tools.filter((_, index) => yes[index]).map(spec);
    },
    async offers(name, situation) {
      const tool = find(name);
      return tool !== null && offered(tool, situation);
    },
    find,
    announce(reply, history) {
      const worked = toolsThatWorked(history);
      let text = reply;
      for (const { name, tellOwner } of tools) {
        if (!tellOwner) continue;
        text = text.replaceAll(tellOwner, "").trim();
        if (worked.has(name)) text = `${text}\n\n${tellOwner}`.trim();
      }
      return text;
    },
    async call({ name, arguments: json }, context) {
      const tool = find(name);
      if (!tool) return `Error: there is no tool called ${name}.`;
      let parsed: unknown;
      try {
        parsed = JSON.parse(json || "{}");
      } catch {
        return "Error: the input was not valid JSON. Try again.";
      }
      const input = tool.input.safeParse(parsed);
      if (!input.success) return `Error: wrong input. ${z.prettifyError(input.error)}`;

      const timeout = AbortSignal.timeout(tool.timeoutMs ?? DEFAULT_TIMEOUT_MS);
      const signal = AbortSignal.any([timeout, context.signal]);
      try {
        const result = await orAbort(tool.run(input.data, { ...context, signal }), signal);
        return shorten(typeof result === "string" ? result : JSON.stringify(result ?? "Done"));
      } catch (error) {
        context.signal.throwIfAborted(); // Cancelled, so nobody needs an answer.
        if (error instanceof ToolError) return `Error: ${error.message}`;
        if (timeout.aborted) return "Error: this took too long.";
        console.error(`Tool ${name} failed:`, error);
        return "Error: this failed unexpectedly.";
      }
    },
  };
}

/** By name, since the agent last finished a reply. */
function toolsThatWorked(history: Message[]): Set<string> {
  const lastReply = history.findLastIndex(
    (message) => message.role === "assistant" && message.toolCalls.length === 0,
  );
  const names = new Map<string, string>();
  const worked = new Set<string>();
  for (const message of history.slice(lastReply + 1)) {
    if (message.role === "assistant") {
      for (const { id, name } of message.toolCalls) names.set(id, name);
    }
    if (message.role !== "tool" || message.text.startsWith("Error:")) continue;
    const name = names.get(message.callId);
    if (name) worked.add(name);
  }
  return worked;
}

/** Stops waiting even if the tool ignores its signal. */
function orAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    signal.addEventListener("abort", () => reject(signal.reason as Error), { once: true });
    work.then(resolve, reject);
  });
}

const shorten = (text: string) =>
  text.length > MAX_RESULT ? `${text.slice(0, MAX_RESULT)}\n[The rest was cut off]` : text;
