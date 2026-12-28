// @nilobot/capabilities: what the AI can do in the outside world. Only reading public web pages
// exists so far. See docs/architecture.md (§6).
export { BlockedUrlError, fetchPublicUrl, type PublicPage } from "./public-fetch.js";
