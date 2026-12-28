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
    };
    return { reasoning: local, fast: local };
  }

  const apiKey = env["OPENROUTER_API_KEY"];
  if (!apiKey) throw new Error("Set OPENROUTER_API_KEY or LOCAL_MODEL. See .env.example.");
  // Free for now: 50 requests a day, or 1,000 once the account has bought 10 credits.
  //
  // FOR PUBLIC AND TEST DATA ONLY. The host may not train on prompts, but may keep them. Free
  // hosts that keep nothing were always busy. Before private data, use a paid model and remove
  // `hostMayKeepPrompts`. Claude caches a conversation only with this in `extraBody`:
  // { cache_control: { type: "ephemeral" } }
  const free = openRouter(
    apiKey,
    {
      model: "recursive/flint-v1.1:free",
      contextTokens: 200_000,
      maxPrice: { input: 0, output: 0 },
    },
    { hostMayKeepPrompts: true },
  );
  return { reasoning: free, fast: free };
}
