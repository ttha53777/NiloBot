// Reading a company's connected apps. The model first opens the task it is doing, and only then
// sees that task's tools, for the apps this company has connected (ADR-0010).
import {
  appLabel,
  ComposioError,
  McpError,
  NotConnectedError,
  ReconnectError,
  type ConnectableApp,
  type ConnectedApps,
} from "@nilobot/capabilities";
import type { Message } from "@nilobot/core";
import { PausedError } from "@nilobot/policy";
import { z } from "zod";
import { TASKS, type AppTool, type Task } from "./app-tool.js";
import { googleAppTools } from "./google.js";
import { defineTool, ToolError, type Tool } from "./tool.js";
import { vendorAppTools } from "./vendors.js";

const all: AppTool[] = [...googleAppTools, ...vendorAppTools];
const taskNames = Object.keys(TASKS) as [Task, ...Task[]];

/** The tools that hand out an app's data, so it can be forgotten on disconnect. */
export const appToolNames = (app: ConnectableApp): string[] =>
  all.filter((tool) => tool.app === app).map(({ name }) => name);

/** Whether the model opened this task since the owner last said something. */
function isOpen(task: Task, history: Message[]): boolean {
  const since = history.slice(history.findLastIndex(({ role }) => role === "user") + 1);
  return since.some(
    (message) =>
      message.role === "assistant" &&
      message.toolCalls.some(
        (call) => call.name === "open_task" && taskIn(call.arguments) === task,
      ),
  );
}

function taskIn(json: string): unknown {
  try {
    return (JSON.parse(json) as { task?: unknown }).task;
  } catch {
    return undefined;
  }
}

/** What the model is told. Null for a mistake of ours, which it cannot do anything about. */
function explain(error: unknown, label: string): string | null {
  if (error instanceof NotConnectedError || error instanceof PausedError) return error.message;
  if (error instanceof ReconnectError) return `The owner has to connect ${label} again.`;
  // The app itself answered that it could not do this.
  if (error instanceof McpError && error.status === null) return `${label} said: ${error.message}`;
  if (error instanceof ComposioError || error instanceof McpError) {
    return `${label} did not answer. The owner may have to connect it again.`;
  }
  return null;
}

/**
 * With `openTasks` false, the tools of every connected app are offered right away. That is for
 * Hermes, which gets its list of tools only once.
 */
export function connectedAppTools(apps: ConnectedApps, { openTasks = true } = {}): Tool[] {
  const openTask = defineTool({
    name: "open_task",
    description: `Get the tools for one kind of work in the business's connected apps: ${Object.entries(
      TASKS,
    )
      .map(([task, what]) => `"${task}" to ${what}`)
      .join(", ")}. Open only what the request needs.`,
    input: z.object({ task: z.enum(taskNames) }),
    effect: "read",
    activity: "Getting ready",
    available: async ({ companyId }) => (await apps.connected(companyId)).length > 0,
    run: ({ task }) => Promise.resolve(`The connected tools for "${task}" are now available.`),
  });

  const readers = all.map(({ name, app, task, description, input, activity, ...definition }) =>
    defineTool({
      name,
      description,
      input,
      effect: "read",
      activity,
      available: async ({ companyId, history }) =>
        (!openTasks || isOpen(task, history)) && (await apps.connected(companyId)).includes(app),
      run: async (value, { companyId, runId, signal }) => {
        const { action } = definition;
        const chosen = typeof action === "string" ? action : action(value);
        try {
          return await apps.execute(companyId, app, chosen, definition.arguments(value), {
            signal,
            runId,
          });
        } catch (error) {
          const message = explain(error, appLabel(app));
          if (message === null) throw error;
          console.error(`${app} ${chosen} failed:`, error);
          throw new ToolError(message);
        }
      },
    }),
  );
  return openTasks ? [openTask, ...readers] : readers;
}
