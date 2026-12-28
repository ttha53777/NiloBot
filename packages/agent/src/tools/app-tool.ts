// How a tool that reads a connected app is written down. See connected-apps.ts for what uses it.
import type { ConnectableApp } from "@nilobot/capabilities";
import { z } from "zod";

export const TASKS = {
  email: "search and read email",
  calendar: "see bookings, shifts, events and to-dos",
  files: "find and read files, documents, spreadsheets and notes",
  payments: "see payments, payouts, invoices, customers and disputes",
  social_media: "see social media posts and how they did",
  website_content: "read the company's own website posts, comments, visitors and orders",
  reviews: "read customer reviews and business locations",
  ads: "see how ads perform",
  website_traffic: "see website visitors and Google searches",
  places: "look up places, such as nearby competitors",
} as const;

export type Task = keyof typeof TASKS;

export interface AppTool<Input = unknown> {
  name: string;
  app: ConnectableApp;
  task: Task;
  /** Must be one that the app allows. The input can choose between several. */
  action: string | ((input: Input) => string);
  description: string;
  input: z.ZodType<Input>;
  activity: string;
  arguments(input: Input): Record<string, unknown>;
}

/** Checks the types of one tool, then forgets them so different tools fit in one list. */
export const appTool = <Input>(tool: AppTool<Input>) => tool as unknown as AppTool;

export const date = z.iso.date().describe("YYYY-MM-DD");
export const id = z.string().trim().min(1).max(200);
export const none = z.object({});
export const startOf = (day: string) => `${day}T00:00:00Z`;
export const endOf = (day: string) => `${day}T23:59:59Z`;
