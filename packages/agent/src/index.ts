// @nilobot/agent: the agent loop, its tools and conversations (ADR-0007).
// See docs/architecture.md (§3).
export { createHermesClient, type HermesClient } from "./hermes/client.js";
export { forgetHermesWork } from "./hermes/forget.js";
export { startToolServer } from "./hermes/tool-server.js";
export { createIdeas, type AnsweredIdea, type Idea, type Ideas } from "./ideas.js";
export { createHermesRun, type HermesOptions } from "./hermes/run.js";
export {
  forgetConversationsThatUsed,
  onlyRunningRun,
  postMessage,
  readHistory,
  startThread,
  type ThreadRef,
} from "./loop/conversation.js";
export { startDispatcher } from "./loop/dispatch.js";
export { followThread, type LiveEvent } from "./loop/live.js";
export {
  createAgentRun,
  type AgentOptions,
  type AgentRunInput,
  type RunLimits,
} from "./loop/run.js";
export {
  createRepeatingCheck,
  createRepeatingWork,
  type RepeatingEntry,
  type RepeatingWork,
} from "./repeating.js";
export { createDailyReview } from "./review.js";
export { describeSituation } from "./situation.js";
export { companyFactsTool } from "./tools/company-facts.js";
export { ideaTools } from "./tools/ideas.js";
export { appToolNames, connectedAppTools } from "./tools/connected-apps.js";
export { recordsTool } from "./tools/records.js";
export { researchTool } from "./tools/research.js";
export { remember } from "./tools/remember.js";
export {
  createToolbox,
  defineTool,
  ToolError,
  type Situation,
  type Tool,
  type Toolbox,
  type ToolContext,
  type ToolEffect,
} from "./tools/tool.js";
export { type Mailbox, type ReceivedMail } from "./unanswered.js";
export { websiteTools } from "./tools/website.js";
export { checkWebsite, type WebsiteReport } from "./website/check-website.js";
export { findProblems, type Finding, type Severity } from "./website/find-problems.js";
