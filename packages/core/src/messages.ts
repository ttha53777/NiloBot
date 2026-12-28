// The language of a conversation with a model, the same for every provider. It is stored in
// the database, so changes must keep old rows readable.

export interface ToolCall {
  /** Links the call to its result. Unique within one reply. */
  id: string;
  name: string;
  /** JSON exactly as the model wrote it. It may be invalid. */
  arguments: string;
}

export type Message =
  | { role: "system" | "user"; text: string }
  | {
      role: "assistant";
      text: string;
      toolCalls: ToolCall[];
      /**
       * Private notes the model needs back unchanged on its next turn, such as its reasoning.
       * They mean nothing to other models.
       */
      modelNotes?: { model: string; value: unknown };
    }
  | { role: "tool"; callId: string; text: string };

export interface ModelUsage {
  model: string;
  inputTokens: number;
  /** The part of `inputTokens` that was read from the provider's cache. */
  cachedInputTokens: number;
  outputTokens: number;
  /** Millionths of a US dollar. */
  costMicros: number;
  /** How long until the first text or tool call, and until the end. */
  firstOutputMs: number;
  totalMs: number;
}
