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
  resource: string;
  signIn: {
    issuer: string;
    register: string;
    authorize: string;
    token: string;
    /** Not every vendor lets us cancel a login. */
    revoke?: string;
    scope?: string;
    /** Extra settings for the sign-in page. */
    extra?: Readonly<Record<string, string>>;
    /** The address of this computer that the vendor accepts. */
    host?: "localhost";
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

const stripe = (operation: string): VendorRead => ({
  tool: "stripe_api_read",
  fixed: { stripe_api_operation_id: operation },
  inputs: ["parameters"],
});
const wordpress = (name: string, inputs: string[] = ["wpcom_site"]): VendorRead => ({
  tool: "execute",
  fixed: { name, input: {} },
  inputs,
});
const wix = (url: string, body: object): VendorRead => ({
  tool: "CallWixSiteAPI",
  fixed: { url, method: "POST", body },
  inputs: ["siteId"],
});

export const vendorApps = app({
  calendly: {
    label: "Calendly",
    server: "https://mcp.calendly.com",
    resource: "https://mcp.calendly.com/",
    signIn: {
      issuer: "https://calendly.com/",
      register: "https://calendly.com/oauth/register",
      authorize: "https://calendly.com/oauth/authorize",
      token: "https://calendly.com/oauth/token",
      scope: "mcp:scheduling:read",
      host: "localhost",
    },
    vendorAllows: "see your event types, bookings and the people who booked",
    niloBotDoes: "see your bookings and who made them",
    reads: {
      account: { tool: "users-get_current_user" },
      bookings: {
        tool: "meetings-list_events",
        fixed: { status: "active", count: 50 },
        inputs: ["user", "min_start_time", "max_start_time"],
      },
      guests: { tool: "meetings-list_event_invitees", inputs: ["uuid"] },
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
  stripe: {
    label: "Stripe",
    server: "https://mcp.stripe.com",
    resource: "https://mcp.stripe.com",
    signIn: {
      issuer: "https://access.stripe.com/mcp",
      register: "https://access.stripe.com/mcp/oauth2/register",
      authorize: "https://access.stripe.com/mcp/oauth2/authorize",
      token: "https://access.stripe.com/mcp/oauth2/token",
      revoke: "https://access.stripe.com/mcp/oauth2/revoke",
      scope: "mcp",
    },
    vendorAllows: "do whatever you tick on Stripe's page, which can include moving money",
    niloBotDoes: "read payments, payouts, invoices, subscriptions, customers and disputes",
    note: "Choose one account and only read access on Stripe's page. Stripe asks you to sign in again every 14 days.",
    reads: {
      balance: { ...stripe("GetBalance"), inputs: [] },
      payments: stripe("GetPaymentIntents"),
      refunds: stripe("GetRefunds"),
      payouts: stripe("GetPayouts"),
      invoices: stripe("GetInvoices"),
      subscriptions: stripe("GetSubscriptions"),
      customers: stripe("GetCustomers"),
      disputes: stripe("GetDisputes"),
    },
  },
  paypal: {
    label: "PayPal",
    server: "https://mcp.paypal.com/mcp",
    resource: "https://mcp.paypal.com/mcp",
    signIn: {
      issuer: "https://mcp.paypal.com",
      register: "https://mcp.paypal.com/register",
      authorize: "https://mcp.paypal.com/authorize",
      token: "https://mcp.paypal.com/token",
      revoke: "https://mcp.paypal.com/token",
      // Leaves out the permission to take payments. Invoicing has no read-only version.
      scope: [
        "openid",
        "email",
        "https://uri.paypal.com/services/invoicing",
        "https://uri.paypal.com/services/reporting/search/read",
        "https://uri.paypal.com/services/disputes/read",
      ].join(" "),
    },
    vendorAllows: "see payments and disputes, and see, create and send invoices",
    niloBotDoes: "read payments, invoices and disputes",
    reads: {
      payments: { tool: "list_transactions", inputs: ["start_date", "end_date"] },
      invoices: { tool: "list_invoices", fixed: { page: 1, page_size: 50 } },
      disputes: { tool: "list_disputes" },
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
  wix: {
    label: "Wix",
    server: "https://mcp.wix.com/mcp",
    resource: "https://mcp.wix.com/mcp",
    signIn: {
      issuer: "https://mcp.wix.com",
      register: "https://mcp.wix.com/register",
      authorize: "https://mcp.wix.com/authorize",
      token: "https://mcp.wix.com/token",
      revoke: "https://mcp.wix.com/token",
      scope: "offline_access",
    },
    vendorAllows: "see, change and publish everything on your Wix sites",
    niloBotDoes: "read your sites, orders and contacts",
    reads: {
      sites: { tool: "ListWixSites" },
      orders: wix("https://www.wixapis.com/ecom/v1/orders/search", {
        search: { cursorPaging: { limit: 50 } },
      }),
      contacts: wix("https://www.wixapis.com/contacts/v4/contacts/query", {
        query: { paging: { limit: 50 } },
      }),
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
