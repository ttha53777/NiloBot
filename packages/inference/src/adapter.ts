import type { Message, ToolCall } from "@nilobot/core";

/** A tool as the model sees it. */
export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema of the input. */
  parameters: Record<string, unknown>;
}

/** Where one kind of work goes. This is the only place that names a model. */
export interface ModelRoute {
  /** Address of an OpenAI-compatible API, up to and including "/v1". */
  baseUrl: string;
  apiKey?: string;
  model: string;
  /** Input and output together. For a local model, what its server is really set to. */
  contextTokens: number;
  /** The most we would pay, in US dollars per million tokens. Zero for local models. */
  maxPrice: { input: number; output: number };
  /** True only if the host neither keeps prompts nor trains on them. */
  privateDataAllowed?: boolean;
  /** Extra fields for this provider's requests. */
  extraBody?: Record<string, unknown>;
}

export interface ModelRequest {
  route: ModelRoute;
  messages: Message[];
  tools: ToolSpec[];
  maxOutputTokens: number;
  signal: AbortSignal;
  /** Called with each new piece of the reply's text. */
  onText?: ((text: string) => void) | undefined;
}

export interface ModelReply {
  text: string;
  toolCalls: ToolCall[];
  modelNotes?: unknown;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  /** In US dollars, when the provider says. */
  cost: number | null;
  firstOutputMs: number;
}

/** Talks to one kind of API. Throws only `ModelError`. */
export type ModelAdapter = (request: ModelRequest) => Promise<ModelReply>;

export class ModelError extends Error {
  override name = "ModelError";
  /** Trying the same request again might work. */
  readonly retryable: boolean;
  /** False only when we are certain that nothing was charged. */
  readonly maybeCharged: boolean;

  constructor(
    message: string,
    options: { retryable: boolean; maybeCharged: boolean; cause?: unknown },
  ) {
    super(message, { cause: options.cause });
    this.retryable = options.retryable;
    this.maybeCharged = options.maybeCharged;
  }
}
