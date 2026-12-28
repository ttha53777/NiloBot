// The Google apps a company can connect through Composio (ADR-0010).
//
// Composio's Google sign-in asks for more than we use. `googleAllows` says what the owner really
// hands over, and `tools` is all that a model can do with it, so only tools that change nothing
// belong there. Writing a draft is separate, because it needs the owner's yes (ADR-0013).

export interface GoogleApp {
  /** What the owner calls it. */
  label: string;
  toolkit: string;
  /** Pinned, so a change at Composio cannot change what a tool does. */
  version: string;
  /** The broadest thing Google will let Composio do. Shown before the owner agrees. */
  googleAllows: string;
  /** What NiloBot does with it. */
  niloBotDoes: string;
  tools: readonly string[];
}

const app = <Name extends string>(apps: Record<Name, GoogleApp>) => apps;

export const googleApps = app({
  gmail: {
    label: "Gmail",
    toolkit: "gmail",
    version: "20261216_01",
    googleAllows: "read, write, send and permanently delete all your email, and see your contacts",
    niloBotDoes:
      "search and read email, and write drafts that you said yes to. It never sends email",
    tools: ["GMAIL_FETCH_EMAILS", "GMAIL_FETCH_MESSAGE_BY_THREAD_ID"],
  },
  google_calendar: {
    label: "Google Calendar",
    toolkit: "googlecalendar",
    version: "20261207_00",
    googleAllows: "see, change, share and delete all your calendars",
    niloBotDoes: "see what is in your calendar",
    tools: ["GOOGLECALENDAR_EVENTS_LIST"],
  },
  google_drive: {
    label: "Google Drive",
    toolkit: "googledrive",
    version: "20261208_00",
    googleAllows: "see, change, create and delete all your Drive files",
    niloBotDoes: "find files by name or content",
    tools: ["GOOGLEDRIVE_FIND_FILE"],
  },
  google_docs: {
    label: "Google Docs",
    toolkit: "googledocs",
    version: "20261214_00",
    googleAllows: "see, change, create and delete all your documents and Drive files",
    niloBotDoes: "read documents",
    tools: ["GOOGLEDOCS_GET_DOCUMENT_PLAINTEXT"],
  },
  google_sheets: {
    label: "Google Sheets",
    toolkit: "googlesheets",
    version: "20261218_00",
    googleAllows: "see, change, create and delete all your spreadsheets and Drive files",
    niloBotDoes: "read spreadsheets",
    tools: ["GOOGLESHEETS_GET_SHEET_NAMES", "GOOGLESHEETS_BATCH_GET"],
  },
  google_slides: {
    label: "Google Slides",
    toolkit: "googleslides",
    version: "20261125_00",
    googleAllows: "see, change, create and delete all your presentations and Drive files",
    niloBotDoes: "read presentations",
    tools: ["GOOGLESLIDES_PRESENTATIONS_GET"],
  },
  google_tasks: {
    label: "Google Tasks",
    toolkit: "googletasks",
    version: "20261116_00",
    googleAllows: "see, change, create and delete all your tasks",
    niloBotDoes: "see your tasks",
    tools: ["GOOGLETASKS_LIST_ALL_TASKS"],
  },
  google_business_profile: {
    label: "Google Business Profile",
    toolkit: "google_business_profile",
    version: "00000000_00",
    googleAllows: "change your business profiles, including replying to reviews",
    niloBotDoes: "read your locations and reviews",
    tools: [
      "GOOGLE_BUSINESS_PROFILE_GET_ACCOUNTS",
      "GOOGLE_BUSINESS_PROFILE_LIST_LOCATIONS",
      "GOOGLE_BUSINESS_PROFILE_GET_REVIEWS",
    ],
  },
  google_ads: {
    label: "Google Ads",
    toolkit: "googleads",
    version: "20261211_00",
    googleAllows: "see and manage your Google Ads accounts",
    niloBotDoes: "see how your ads perform",
    tools: ["GOOGLEADS_LIST_ACCESSIBLE_CUSTOMERS", "GOOGLEADS_SEARCH_GAQL"],
  },
  google_analytics: {
    label: "Google Analytics",
    toolkit: "google_analytics",
    version: "20261201_00",
    googleAllows: "see and change your Analytics accounts",
    niloBotDoes: "read website traffic reports",
    tools: ["GOOGLE_ANALYTICS_LIST_ACCOUNT_SUMMARIES", "GOOGLE_ANALYTICS_RUN_REPORT"],
  },
  google_search_console: {
    label: "Google Search Console",
    toolkit: "google_search_console",
    version: "20261211_00",
    googleAllows: "see and manage your sites in Search Console",
    niloBotDoes: "see which searches bring people to your website",
    tools: ["GOOGLE_SEARCH_CONSOLE_LIST_SITES", "GOOGLE_SEARCH_CONSOLE_SEARCH_ANALYTICS_QUERY"],
  },
  google_maps: {
    label: "Google Maps",
    toolkit: "google_maps",
    version: "20261204_00",
    googleAllows: "see, change and delete everything in your Google Cloud account",
    niloBotDoes: "look up places",
    tools: ["GOOGLE_MAPS_TEXT_SEARCH", "GOOGLE_MAPS_GET_PLACE_DETAILS"],
  },
});

export type GoogleAppName = keyof typeof googleApps;

export const googleAppNames = Object.keys(googleApps) as GoogleAppName[];

/** What can be connected now. Business Profile and Maps wait (ADR-0010). */
export const switchedOnApps: readonly GoogleAppName[] = [
  "gmail",
  "google_calendar",
  "google_drive",
  "google_docs",
  "google_sheets",
  "google_slides",
  "google_tasks",
  "google_ads",
  "google_analytics",
  "google_search_console",
];

export const isGoogleApp = (name: string): name is GoogleAppName => Object.hasOwn(googleApps, name);

/** What the owner reads and agrees to before Google's page opens. */
export function consentText(name: GoogleAppName): string {
  const { label, googleAllows, niloBotDoes } = googleApps[name];
  return [
    `Connect ${label}`,
    `NiloBot will only ${niloBotDoes}.`,
    `The permission itself is wider: Google will let our connection service, Composio, ${googleAllows}.`,
    "Composio keeps the permission, and a copy of what NiloBot asks for and receives for up to a year unless that is turned off for our account.",
    "You can disconnect at any time.",
  ].join("\n");
}
