// @nilobot/capabilities: what the AI can do in the outside world. So far it can read public
// websites and connected apps. See docs/architecture.md (§6).
export {
  createConnections,
  type AppName,
  type Connection,
  type Connections,
} from "./connections/connections.js";
export {
  consentText,
  googleAppNames,
  googleApps,
  isGoogleApp,
  switchedOnApps,
  type GoogleApp,
  type GoogleAppName,
} from "./composio/apps.js";
export { ComposioError, createComposio, type Composio } from "./composio/client.js";
export { createLinkedApps, NotConnectedError, type LinkedApps } from "./composio/linked-apps.js";
export { createDemoOutbox, type DemoOutbox, type EmailDraft } from "./demo-outbox.js";
export {
  appLabel,
  combineApps,
  type ConnectableApp,
  type ConnectedApps,
} from "./connected-apps.js";
export {
  isVendorApp,
  vendorAppNames,
  vendorApps,
  vendorConsentText,
  type VendorApp,
  type VendorAppName,
} from "./vendor/apps.js";
export type { OwnClient, VendorLogin, VendorSignIn } from "./vendor/oauth.js";
export { createVendorApps, type VendorApps } from "./vendor/vendor-apps.js";
export { createVault, type Vault } from "./connections/vault.js";
export type { Email, EmailSummary } from "./google/gmail-message.js";
export { createGmail, GmailError, type EmailThread, type Gmail } from "./google/gmail.js";
export {
  createGoogleOAuth,
  ReconnectError,
  type GoogleClient,
  type GoogleOAuth,
} from "./google/oauth.js";
export { callMcpTool, McpError } from "./mcp.js";
export {
  crawlSite,
  CrawlError,
  siteName,
  type BrokenLink,
  type CrawlLimit,
  type CrawlOptions,
  type SiteCrawl,
  type SitePage,
} from "./crawl-site.js";
export {
  BlockedUrlError,
  fetchPublicUrl,
  type PublicFetch,
  type PublicPage,
} from "./public-fetch.js";
export { startPublicProxy } from "./public-proxy.js";
