// @nilobot/agent: the intelligence loop. Only the website check exists so far.
// See docs/architecture.md (§3).
export { checkWebsite, type WebsiteReport } from "./website/check-website.js";
export { findProblems, type Finding, type Severity } from "./website/find-problems.js";
