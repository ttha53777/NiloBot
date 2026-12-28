// @nilobot/capabilities: what the AI can do in the outside world. Only reading public websites
// exists so far. See docs/architecture.md (§6).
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
