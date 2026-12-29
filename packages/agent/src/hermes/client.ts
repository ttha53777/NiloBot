// Talks to one company's Hermes container (ADR-0012), through its "runs" API. Checked against the
// source of v1.1.2.

export interface HermesRun {
  /**
   * `cancelled` also covers runs that were cut off. `unknown` means Hermes restarted during the
   * run: it holds up the conversation until `releaseLost`.
   */
  status: string;
  output?: string;
  error?: string;
  usage?: { input_tokens?: number; output_tokens?: number; cache_read_tokens?: number };
  admission_id?: string;
  execution_generation?: number;
  /** Questions that Hermes waits on. */
  pending_controls?: { prompt_id: string; kind: string }[];
}

export type HermesEvent = { event: string; delta?: string; tool?: string };

export interface HermesClient {
  /** Repeating the same key, input and instructions returns the first run. */
  start(request: {
    key: string;
    sessionId: string;
    input: string;
    /** From us, not from the owner. Only for this run. */
    instructions?: string;
  }): Promise<string>;
  /** Null if Hermes no longer knows the run. */
  find(runId: string): Promise<HermesRun | null>;
  /** Follows a run until it ends. Events can get lost, so `find` is what counts. */
  follow(runId: string, onEvent: (event: HermesEvent) => void, signal: AbortSignal): Promise<void>;
  /** Nobody can answer during a run, so approvals are denied and questions sent back. */
  answerForNobody(runId: string, run: HermesRun): Promise<void>;
  releaseLost(runId: string, run: HermesRun): Promise<void>;
  stop(runId: string): Promise<void>;
}

const TIMEOUT_MS = 30_000;
const NOBODY =
  "Nobody can answer now. Continue without it, or finish and put the question in your reply.";

export function createHermesClient({ url, key }: { url: string; key: string }): HermesClient {
  const send = (path: string, init: RequestInit = {}) =>
    // Our own container, on an address from our own configuration.
    // eslint-disable-next-line no-restricted-globals
    fetch(`${url}/v1/runs${path}`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      redirect: "error",
      ...init,
      headers: {
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        ...(init.headers as Record<string, string> | undefined),
      },
    });
  const post = async (path: string, body: unknown, headers: Record<string, string> = {}) => {
    const response = await send(path, { method: "POST", body: JSON.stringify(body), headers });
    if (!response.ok) throw await failure(response);
    return response.json();
  };
  const at = (runId: string, action = "") => `/${encodeURIComponent(runId)}${action}`;

  return {
    async start({ key: idempotencyKey, sessionId, input, instructions }) {
      const body = { input, session_id: sessionId, ...(instructions && { instructions }) };
      const run = (await post("", body, { "idempotency-key": idempotencyKey })) as {
        run_id?: string;
      };
      if (!run.run_id) throw new Error("Hermes did not start a run");
      return run.run_id;
    },

    async find(runId) {
      const response = await send(at(runId));
      if (response.status === 404) return null;
      if (!response.ok) throw await failure(response);
      return (await response.json()) as HermesRun;
    },

    async follow(runId, onEvent, signal) {
      const response = await send(at(runId, "/events"), { signal });
      if (!response.ok) throw await failure(response);
      const decoder = new TextDecoder();
      let rest = "";
      for await (const bytes of (response.body ?? []) as AsyncIterable<Uint8Array>) {
        const lines = (rest + decoder.decode(bytes, { stream: true })).split(/\r?\n/);
        rest = lines.pop() ?? "";
        for (const line of lines) {
          if (line.startsWith("data: {")) onEvent(JSON.parse(line.slice(6)) as HermesEvent);
        }
      }
    },

    async answerForNobody(runId, { pending_controls = [], execution_generation }) {
      for (const { prompt_id: request_id, kind } of pending_controls) {
        const prompt = { request_id, execution_generation };
        if (kind === "approval") await post(at(runId, "/approval"), { ...prompt, choice: "deny" });
        if (kind === "clarify") await post(at(runId, "/clarify"), { ...prompt, answer: NOBODY });
      }
    },

    async releaseLost(runId, { admission_id, execution_generation }) {
      await post(at(runId, "/resolve-unknown"), { admission_id, execution_generation });
    },

    async stop(runId) {
      await post(at(runId, "/stop"), {});
    },
  };
}

async function failure(response: Response): Promise<Error> {
  const text = (await response.text().catch(() => "")).slice(0, 300);
  return new Error(`Hermes answered ${response.status}: ${text}`);
}
