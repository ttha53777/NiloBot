// @nilobot/inference: the only way to use a model. Callers name a kind of task, and the routes
// decide which model does it (ADR-0002, ADR-0007). See docs/architecture.md (§7).
export {
  ModelError,
  type ModelAdapter,
  type ModelReply,
  type ModelRequest,
  type ModelRoute,
  type ToolSpec,
} from "./adapter.js";
export { estimateTokens } from "./chat-completions.js";
export {
  createInference,
  priceOf,
  type Inference,
  type InferenceRequest,
  type InferenceResult,
  type ModelRoutes,
  type TaskClass,
} from "./gateway.js";
export { startModelServer, type ModelServer, type ModelServerOptions } from "./model-server.js";
export { hermesRoute, routesFromEnv } from "./routes.js";
