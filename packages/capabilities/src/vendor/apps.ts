// Apps we reach through the vendor's own MCP server (ADR-0011).
//
// `reads` is all that NiloBot can do with an app. Each one names a tool on the vendor's server.
// Some vendors offer one tool for everything, so `fixed` pins what it does: a caller cannot
// change it. Only reads belong here until the policy gate exists.
//
// The addresses are written down, not looked up, so an app's answers cannot send a login elsewhere.

export interface VendorRead {
  tool: string;
  fixed?: Readonly<Record<string, unknown>>;
  /** What a caller may fill in. */
  inputs?: readonly string[];
}

export interface VendorApp {
  /** What the owner calls it. */
  label: string;
  server: string;
  /** What the login is for, exactly as the vendor writes it. */
  resource?: string;
  signIn: {
    issuer: string;
    /**
     * Where NiloBot registers itself. Google does not offer that: there we use an app that we made
     * ourselves, see `OwnClient`.
     */
    register?: string;
    authorize: string;
    token: string;
    /** Not every vendor lets us cancel a login. */
    revoke?: string;
    scope?: string;
    /** Extra settings for the sign-in page. */
    extra?: Readonly<Record<string, string>>;
    /** The address of this computer that the vendor accepts. */
    host?: "localhost";
    /**
     * Cancelling one login also cancels every other app of this vendor, and each app gets exactly
     * the permissions in `scope`.
     */
    isShared?: true;
  };
  /** The broadest thing the login allows. Shown before the owner agrees. */
  vendorAllows: string;
  /** What NiloBot does with it. */
  niloBotDoes: string;
  /** Anything else the owner should know before agreeing. */
  note?: string;
  reads: Readonly<Record<string, VendorRead>>;
}

const app = <Name extends string>(apps: Record<Name, VendorApp>) => apps;

const wordpress = (name: string, inputs: string[] = ["wpcom_site"]): VendorRead => ({
  tool: "execute",
  fixed: { name, input: {} },
  inputs,
});

/** Google's Workspace apps. `/v1self` is for apps like ours, which cannot show Google's own questions. */
const google = (
  service: string,
  permissions: string[],
  rest: Pick<VendorApp, "label" | "vendorAllows" | "niloBotDoes" | "note" | "reads">,
): VendorApp => ({
  ...rest,
  server: `https://${service}mcp.googleapis.com/mcp/v1self`,
  signIn: {
    issuer: "https://accounts.google.com",
    authorize: "https://accounts.google.com/o/oauth2/v2/auth",
    token: "https://oauth2.googleapis.com/token",
    revoke: "https://oauth2.googleapis.com/revoke",
    scope: permissions.map((name) => `https://www.googleapis.com/auth/${name}`).join(" "),
    // Otherwise Google leaves out what we need to stay signed in.
    extra: { access_type: "offline", prompt: "consent select_account" },
    isShared: true,
  },
});

/** Input names were checked against Google's servers on 2026-12-31. */
export const vendorApps = app({
  gmail: google("gmail", ["gmail.readonly", "gmail.compose"], {
    label: "Gmail",
    vendorAllows: "read all your email, and write and send email as you",
    niloBotDoes:
      "search and read email, and write drafts that you said yes to. It never sends email",
    reads: {
      search: { tool: "search_threads", fixed: { pageSize: 20 }, inputs: ["query"] },
      thread: {
        tool: "get_thread",
        fixed: { messageFormat: "PLAIN_TEXT" },
        inputs: ["threadId"],
      },
    },
  }),
  google_calendar: google("calendar", ["calendar.events.readonly"], {
    label: "Google Calendar",
    vendorAllows: "see the events in all your calendars",
    niloBotDoes: "see what is in your main calendar",
    reads: {
      events: {
        tool: "list_events",
        fixed: { orderBy: "startTime", pageSize: 50 },
        inputs: ["startTime", "endTime"],
      },
    },
  }),
  google_drive: google("drive", ["drive.readonly"], {
    label: "Google Drive",
    vendorAllows: "see and download all your Drive files",
    niloBotDoes: "find files by name or content",
    reads: { search: { tool: "search_files", fixed: { pageSize: 20 }, inputs: ["query"] } },
  }),
  google_docs: google("docs", ["documents.readonly"], {
    label: "Google Docs",
    vendorAllows: "see all your documents",
    niloBotDoes: "read documents",
    reads: { document: { tool: "read_doc", inputs: ["documentId"] } },
  }),
  google_sheets: google("sheets", ["spreadsheets.readonly"], {
    label: "Google Sheets",
    vendorAllows: "see all your spreadsheets",
    niloBotDoes: "read spreadsheets",
    reads: {
      tabs: {
        tool: "get_spreadsheet",
        fixed: { fields: ["sheets.properties.title"] },
        inputs: ["spreadsheetId"],
      },
      cells: { tool: "get_values", inputs: ["spreadsheetId", "range"] },
    },
  }),
  google_slides: google("slides", ["presentations.readonly"], {
    label: "Google Slides",
    vendorAllows: "see all your presentations",
    niloBotDoes: "read presentations",
    reads: {
      presentation: {
        tool: "read_presentation",
        fixed: {
          fields: [
            "title",
            "slides(objectId,pageElements(shape(text(textElements(textRun(content)))),table))",
          ],
        },
        inputs: ["presentationId"],
      },
    },
  }),
  google_tasks: google("tasks", ["tasks.readonly"], {
    label: "Google Tasks",
    vendorAllows: "see your tasks",
    niloBotDoes: "see your tasks",
    // Google leaves out finished tasks by itself.
    reads: { tasks: { tool: "list_tasks", fixed: { pageSize: 100 } } },
  }),
  calendly: {
    label: "Calendly",
    server: "https://mcp.calendly.com",
    resource: "https://mcp.calendly.com/",
    signIn: {
      issuer: "https://calendly.com/",
      register: "https://calendly.com/oauth/register",
      authorize: "https://calendly.com/oauth/authorize",
      token: "https://calendly.com/oauth/token",
      // Calendly refuses to give one without the other.
      scope: "mcp:scheduling:read mcp:scheduling:write",
      host: "localhost",
    },
    vendorAllows: "see, make, change and cancel your event types and bookings",
    niloBotDoes: "see your bookings and who made them",
    // Calendly does not publish the input names. These matched its server on 2026-12-28.
    reads: {
      account: { tool: "users-get_current_user" },
      bookings: {
        tool: "meetings-list_events",
        fixed: { status: "active", count: 15 },
        inputs: ["user", "min_start_time", "max_start_time", "page_token"],
      },
      guests: { tool: "meetings-list_event_invitees", inputs: ["uri"] },
    },
  },
  notion: {
    label: "Notion",
    server: "https://mcp.notion.com/mcp",
    resource: "https://mcp.notion.com/mcp",
    signIn: {
      issuer: "https://mcp.notion.com",
      register: "https://mcp.notion.com/register",
      authorize: "https://mcp.notion.com/authorize",
      token: "https://mcp.notion.com/token",
      revoke: "https://mcp.notion.com/token",
      scope: "default",
    },
    vendorAllows: "see, change and delete everything you can in Notion",
    niloBotDoes: "search and read pages",
    reads: {
      search: { tool: "notion-search", fixed: { page_size: 20 }, inputs: ["query"] },
      page: { tool: "notion-fetch", inputs: ["id"] },
    },
  },
  buffer: {
    label: "Buffer",
    server: "https://mcp.buffer.com/mcp",
    resource: "https://mcp.buffer.com/mcp",
    signIn: {
      issuer: "https://auth.buffer.com",
      register: "https://auth.buffer.com/reg",
      authorize: "https://auth.buffer.com/auth",
      token: "https://auth.buffer.com/token",
      scope: "account:read posts:read insights:read offline_access",
      extra: { prompt: "consent" }, // Without it, the login cannot be renewed.
    },
    vendorAllows: "see your social media accounts, posts and results",
    niloBotDoes: "read your posts and how they did",
    reads: {
      account: { tool: "get_account" },
      channels: { tool: "list_channels", inputs: ["organizationId"] },
      posts: { tool: "list_posts", fixed: { first: 30 }, inputs: ["organizationId", "status"] },
      results: {
        tool: "get_aggregated_post_metrics",
        inputs: ["organizationId", "startDateTime", "endDateTime"],
      },
    },
  },
  wordpress: {
    label: "WordPress.com",
    server: "https://public-api.wordpress.com/wpcom/v2/mcp/v1",
    resource: "https://public-api.wordpress.com/wpcom/v2/mcp/v1",
    signIn: {
      issuer: "https://public-api.wordpress.com",
      register: "https://public-api.wordpress.com/oauth2-1/register",
      authorize: "https://public-api.wordpress.com/oauth2-1/authorize",
      token: "https://public-api.wordpress.com/oauth2-1/token",
      revoke: "https://public-api.wordpress.com/oauth2-1/revoke",
    },
    vendorAllows: "do whatever access level you choose on WordPress.com's page",
    niloBotDoes: "read posts, pages, comments and visitor numbers",
    note: "Choose read-only access on WordPress.com's page. That choice also applies to other AI apps connected to your account.",
    reads: {
      sites: wordpress("wpcom/user-sites", []),
      posts: wordpress("wpcom-mcp/posts-list"),
      pages: wordpress("wpcom-mcp/pages-list"),
      comments: wordpress("wpcom-mcp/comments-list"),
      visitors: wordpress("wpcom/jetpack-stats-overview"),
    },
  },
});

export type VendorAppName = keyof typeof vendorApps;

export const vendorAppNames = Object.keys(vendorApps) as VendorAppName[];

export const isVendorApp = (name: string): name is VendorAppName => Object.hasOwn(vendorApps, name);

/** What the owner reads and agrees to before the vendor's page opens. */
export function vendorConsentText(name: VendorAppName): string {
  const { label, niloBotDoes, vendorAllows, note } = vendorApps[name];
  return [
    `Connect ${label}`,
    `NiloBot will only ${niloBotDoes}.`,
    `The permission itself may be wider: it can let NiloBot ${vendorAllows}.`,
    ...(note ? [note] : []),
    "NiloBot keeps the login encrypted. You can disconnect at any time.",
  ].join("\n");
}
