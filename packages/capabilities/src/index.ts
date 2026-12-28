// @nilobot/capabilities: what the AI can do in the outside world. So far it can read public
// websites and a connected Gmail account. See docs/architecture.md (§6).
export {
  createConnections,
  type AppName,
  type Connection,
  type Connections,
} from "./connections/connections.js";
export { createVault, type Vault } from "./connections/vault.js";
export { createGmail, type EmailThread, type Gmail } from "./google/gmail.js";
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
