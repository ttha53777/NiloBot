import type { ModelRoute } from "./adapter.js";
import type { ModelRoutes } from "./gateway.js";

/** OpenRouter gives us many hosted models behind one key (ADR-0007). */
function openRouter(
  apiKey: string,
  { model, contextTokens, maxPrice, extraBody }: Omit<ModelRoute, "baseUrl" | "apiKey">,
  { hostMayKeepPrompts = false } = {},
): ModelRoute {
  return {
    baseUrl: "https://openrouter.ai/api/v1",
    apiKey,
    model,
    contextTokens,
    maxPrice,
    privateDataAllowed: !hostMayKeepPrompts,
    extraBody: {
      ...extraBody,
      provider: {
        // The defaults allow hosts that keep prompts, and hosts that ignore settings.
        data_collection: "deny",
        ...(!hostMayKeepPrompts && { zdr: true }),
        require_parameters: true,
        max_price: { prompt: maxPrice.input, completion: maxPrice.output },
      },
    },
  };
}

/**
 * Picks the models. With LOCAL_MODEL set, everything goes to that model and nothing leaves
 * this machine. To try another hosted model, change it here and run the same tasks again.
 */
export function routesFromEnv(env: NodeJS.ProcessEnv): ModelRoutes {
  const localModel = env["LOCAL_MODEL"];
  if (localModel) {
    const contextTokens = Number(env["LOCAL_CONTEXT_TOKENS"]);
    if (!Number.isSafeInteger(contextTokens) || contextTokens <= 0) {
      throw new Error("Set LOCAL_CONTEXT_TOKENS to the context size of your local model server");
    }
    const local: ModelRoute = {
      baseUrl: env["LOCAL_INFERENCE_URL"] || "http://localhost:11434/v1",
      model: localModel,
      contextTokens,
      maxPrice: { input: 0, output: 0 },
      privateDataAllowed: true,
    };
    return { reasoning: local, fast: local };
  }

  const apiKey = env["OPENROUTER_API_KEY"];
  if (!apiKey) throw new Error("Set OPENROUTER_API_KEY or LOCAL_MODEL. See .env.example.");
  // Paid, on a host that keeps no prompts, so it may see connected apps (ADR-0010).
  const claude = openRouter(apiKey, {
    model: "anthropic/claude-haiku-5.5",
    contextTokens: 90_000, // From 100,000 on, every token costs five times as much.
    maxPrice: { input: 0.125, output: 0.5 }, // The highest rate, for writing to the cache.
    extraBody: { cache_control: { type: "ephemeral" } }, // Claude caches only when asked to.
  });
  return { reasoning: claude, fast: claude };
}
