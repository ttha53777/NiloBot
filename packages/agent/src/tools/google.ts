// Reading a company's connected Google apps. The model first opens the task it is doing, and only
// then sees that task's tools, for the apps this company has connected (ADR-0010).
import {
  ComposioError,
  googleApps,
  NotConnectedError,
  type GoogleAppName,
  type LinkedApps,
} from "@nilobot/capabilities";
import type { Message } from "@nilobot/core";
import { z } from "zod";
import { defineTool, ToolError, type Situation, type Tool } from "./tool.js";

const TASKS = {
  email: "search and read email",
  calendar: "see bookings, shifts and events",
  files: "find and read files, documents and spreadsheets",
  reviews: "read customer reviews and business locations",
  ads: "see how ads perform",
  website_traffic: "see website visitors and Google searches",
  places: "look up places, such as nearby competitors",
} as const;

type Task = keyof typeof TASKS;
const taskNames = Object.keys(TASKS) as [Task, ...Task[]];

interface Definition<Input> {
  name: string;
  app: GoogleAppName;
  task: Task;
  /** Must be one that the app allows. */
  action: string;
  description: string;
  input: z.ZodType<Input>;
  activity: string;
  arguments(input: Input): Record<string, unknown>;
}

const date = z.iso.date().describe("YYYY-MM-DD");
const id = z.string().trim().min(1).max(200);
const none = z.object({});
/** A value inside quotes in a Drive search. */
const quoted = (text: string) => text.replaceAll("\\", "\\\\").replaceAll("'", "\\'");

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

export function googleTools(apps: LinkedApps): Tool[] {
  const tool = <Input>(definition: Definition<Input>) => {
    const { name, app, task, action, description, input, activity } = definition;
    return defineTool<Input>({
      name,
      description,
      input,
      effect: "read",
      activity,
      available: async ({ companyId, history }: Situation) =>
        isOpen(task, history) && (await apps.connected(companyId)).includes(app),
      run: async (value, { companyId, signal }) => {
        try {
          const args = definition.arguments(value);
          return await apps.execute(companyId, app, action, args, signal);
        } catch (error) {
          if (error instanceof NotConnectedError) throw new ToolError(error.message);
          if (!(error instanceof ComposioError)) throw error;
          console.error(`${action} failed:`, error.message);
          throw new ToolError(
            `${googleApps[app].label} did not answer. The owner may have to connect it again.`,
          );
        }
      },
    });
  };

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

  return [
    openTask,
    tool({
      name: "search_email",
      app: "gmail",
      task: "email",
      action: "GMAIL_FETCH_EMAILS",
      description: "Search the company's email, newest first. Takes Gmail's search syntax.",
      input: z.object({ query: z.string().max(500).default("newer_than:7d in:inbox") }),
      activity: "Searching your email",
      arguments: ({ query }) => ({
        query,
        max_results: 20,
        include_payload: false,
        verbose: false,
        include_spam_trash: false,
      }),
    }),
    tool({
      name: "read_email",
      app: "gmail",
      task: "email",
      action: "GMAIL_FETCH_MESSAGE_BY_THREAD_ID",
      description: "Read one whole email conversation found with search_email.",
      input: z.object({ thread_id: id }),
      activity: "Reading an email",
      arguments: (input) => input,
    }),
    tool({
      name: "list_events",
      app: "google_calendar",
      task: "calendar",
      action: "GOOGLECALENDAR_EVENTS_LIST",
      description: "List what is in the company's main calendar between two dates.",
      input: z.object({ from: date, to: date }),
      activity: "Looking at your calendar",
      arguments: ({ from, to }) => ({
        calendarId: "primary",
        timeMin: `${from}T00:00:00Z`,
        timeMax: `${to}T23:59:59Z`,
        singleEvents: true,
        orderBy: "startTime",
        maxResults: 50,
      }),
    }),
    tool({
      name: "find_file",
      app: "google_drive",
      task: "files",
      action: "GOOGLEDRIVE_FIND_FILE",
      description: "Find files in Google Drive whose name or content has these words.",
      input: z.object({ words: z.string().trim().min(1).max(200) }),
      activity: "Looking through your files",
      arguments: ({ words }) => ({
        q: `(name contains '${quoted(words)}' or fullText contains '${quoted(words)}') and trashed = false`,
        pageSize: 20,
      }),
    }),
    tool({
      name: "read_document",
      app: "google_docs",
      task: "files",
      action: "GOOGLEDOCS_GET_DOCUMENT_PLAINTEXT",
      description: "Read the text of a Google Doc.",
      input: z.object({ document_id: id }),
      activity: "Reading a document",
      arguments: (input) => input,
    }),
    tool({
      name: "list_sheet_names",
      app: "google_sheets",
      task: "files",
      action: "GOOGLESHEETS_GET_SHEET_NAMES",
      description: "List the tabs of a Google spreadsheet.",
      input: z.object({ spreadsheet_id: id }),
      activity: "Opening a spreadsheet",
      arguments: (input) => input,
    }),
    tool({
      name: "read_sheet",
      app: "google_sheets",
      task: "files",
      action: "GOOGLESHEETS_BATCH_GET",
      description: 'Read cells of a Google spreadsheet, such as "Sales!A1:F200".',
      input: z.object({ spreadsheet_id: id, ranges: z.array(id).min(1).max(5) }),
      activity: "Reading a spreadsheet",
      arguments: (input) => input,
    }),
    tool({
      name: "list_business_accounts",
      app: "google_business_profile",
      task: "reviews",
      action: "GOOGLE_BUSINESS_PROFILE_GET_ACCOUNTS",
      description: "List the company's Google Business Profile accounts. Start here for reviews.",
      input: none,
      activity: "Looking up your business profile",
      arguments: () => ({}),
    }),
    tool({
      name: "list_business_locations",
      app: "google_business_profile",
      task: "reviews",
      action: "GOOGLE_BUSINESS_PROFILE_LIST_LOCATIONS",
      description: 'List the locations of a business account, such as "accounts/123".',
      input: z.object({ account_name: id }),
      activity: "Looking up your locations",
      arguments: ({ account_name }) => ({
        account_name,
        read_mask: "name,title,storefrontAddress",
      }),
    }),
    tool({
      name: "list_reviews",
      app: "google_business_profile",
      task: "reviews",
      action: "GOOGLE_BUSINESS_PROFILE_GET_REVIEWS",
      description: "Read the newest reviews of one location.",
      input: z.object({ account_name: id, location_name: id }),
      activity: "Reading your reviews",
      arguments: (input) => ({ ...input, page_size: 20, order_by: "updateTime desc" }),
    }),
    tool({
      name: "list_ad_accounts",
      app: "google_ads",
      task: "ads",
      action: "GOOGLEADS_LIST_ACCESSIBLE_CUSTOMERS",
      description: "List the Google Ads accounts the company can see.",
      input: none,
      activity: "Looking up your ads",
      arguments: () => ({}),
    }),
    tool({
      name: "query_ads",
      app: "google_ads",
      task: "ads",
      action: "GOOGLEADS_SEARCH_GAQL",
      description: "Get figures from a Google Ads account with a GAQL query.",
      input: z.object({
        customer_id: id,
        query: z
          .string()
          .max(2_000)
          .regex(/^\s*SELECT\s/i, "Must be a GAQL query starting with SELECT"),
      }),
      activity: "Looking at your ads",
      arguments: (input) => input,
    }),
    tool({
      name: "list_analytics_properties",
      app: "google_analytics",
      task: "website_traffic",
      action: "GOOGLE_ANALYTICS_LIST_ACCOUNT_SUMMARIES",
      description: "List the Google Analytics accounts and their properties.",
      input: none,
      activity: "Looking up your website statistics",
      arguments: () => ({}),
    }),
    tool({
      name: "run_analytics_report",
      app: "google_analytics",
      task: "website_traffic",
      action: "GOOGLE_ANALYTICS_RUN_REPORT",
      description: "Get website traffic figures from Google Analytics.",
      input: z.object({
        property: z.string().regex(/^properties\/\d+$/),
        start_date: date,
        end_date: date,
        metrics: z.array(id).min(1).max(10).describe('Such as "activeUsers" or "sessions"'),
        dimensions: z.array(id).max(5).default([]).describe('Such as "date" or "city"'),
      }),
      activity: "Looking at your website traffic",
      arguments: ({ property, start_date, end_date, metrics, dimensions }) => ({
        property,
        dateRanges: [{ startDate: start_date, endDate: end_date }],
        metrics: metrics.map((name) => ({ name })),
        dimensions: dimensions.map((name) => ({ name })),
        limit: 100,
      }),
    }),
    tool({
      name: "list_search_sites",
      app: "google_search_console",
      task: "website_traffic",
      action: "GOOGLE_SEARCH_CONSOLE_LIST_SITES",
      description: "List the company's websites in Google Search Console.",
      input: none,
      activity: "Looking up your website in Google",
      arguments: () => ({}),
    }),
    tool({
      name: "search_performance",
      app: "google_search_console",
      task: "website_traffic",
      action: "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY",
      description: "See how often a website appears in Google searches and gets visited.",
      input: z.object({
        site_url: z.string().max(500),
        start_date: date,
        end_date: date,
        dimensions: z
          .array(z.enum(["query", "page", "date", "country", "device"]))
          .default(["query"]),
      }),
      activity: "Looking at your Google searches",
      arguments: (input) => ({ ...input, row_limit: 50 }),
    }),
    tool({
      name: "find_places",
      app: "google_maps",
      task: "places",
      action: "GOOGLE_MAPS_TEXT_SEARCH",
      description: 'Search Google Maps. Include the area, such as "Thai restaurants in Leeds".',
      input: z.object({ query: z.string().trim().min(1).max(300) }),
      activity: "Searching the map",
      arguments: ({ query }) => ({
        textQuery: query,
        maxResultCount: 10,
        fieldMask: "id,displayName,formattedAddress,rating,userRatingCount,businessStatus",
      }),
    }),
    tool({
      name: "place_details",
      app: "google_maps",
      task: "places",
      action: "GOOGLE_MAPS_GET_PLACE_DETAILS",
      description: "Get hours, rating and contact details of a place found with find_places.",
      input: z.object({ place_id: z.string().regex(/^[\w-]+$/) }),
      activity: "Looking up a place",
      arguments: ({ place_id }) => ({
        name: `places/${place_id}`,
        fieldMask:
          "displayName,formattedAddress,rating,userRatingCount,regularOpeningHours,websiteUri,nationalPhoneNumber",
      }),
    }),
  ];
}

/** The tools that hand out each app's data, so it can be forgotten on disconnect. */
export const googleToolNames: Record<GoogleAppName, string[]> = {
  gmail: ["search_email", "read_email"],
  google_calendar: ["list_events"],
  google_drive: ["find_file"],
  google_docs: ["read_document"],
  google_sheets: ["list_sheet_names", "read_sheet"],
  google_business_profile: ["list_business_accounts", "list_business_locations", "list_reviews"],
  google_ads: ["list_ad_accounts", "query_ads"],
  google_analytics: ["list_analytics_properties", "run_analytics_report"],
  google_search_console: ["list_search_sites", "search_performance"],
  google_maps: ["find_places", "place_details"],
};
