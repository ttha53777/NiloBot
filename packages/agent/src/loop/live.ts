import { listen, notify, type Db } from "@nilobot/db";

/**
 * What is happening right now, for showing progress. Events can get lost, so the saved
 * conversation is what counts.
 */
export type LiveEvent =
  /** The agent starts on a reply. After a failed attempt, it starts the same reply over. */
  | { type: "thinking" }
  | { type: "text"; text: string }
  | { type: "working"; activity: string }
  | { type: "finished"; runId: string };

const CHANNEL = "agent_live";
/** Fast enough to look like typing. Sending every word would be a lot of database traffic. */
const BATCH_MS = 100;
/** Stays below the 8000 bytes Postgres allows, even if every character takes six bytes. */
const MAX_TEXT = 1_200;

export interface LiveFeed {
  send(event: LiveEvent): void;
  /** Resolves once everything is sent. Never throws: progress is not worth failing for. */
  flush(): Promise<void>;
}

export function createLiveFeed(db: Db, threadId: string): LiveFeed {
  let text = "";
  let timer: NodeJS.Timeout | undefined;
  let sending = Promise.resolve();

  const push = (event: LiveEvent) => {
    sending = sending.then(() => notify(db, CHANNEL, { threadId, event })).catch(() => undefined);
  };
  const pushText = () => {
    clearTimeout(timer);
    timer = undefined;
    for (let i = 0; i < text.length; i += MAX_TEXT) {
      push({ type: "text", text: text.slice(i, i + MAX_TEXT) });
    }
    text = "";
  };
  return {
    send(event) {
      if (event.type === "text") {
        text += event.text;
        timer ??= setTimeout(pushText, BATCH_MS);
      } else {
        pushText();
        push(event);
      }
    },
    flush() {
      pushText();
      return sending;
    },
  };
}

/** Follows one conversation from any process. */
export function followThread(
  databaseUrl: string,
  threadId: string,
  onEvent: (event: LiveEvent) => void,
): Promise<{ close(): Promise<void> }> {
  return listen(databaseUrl, CHANNEL, (payload) => {
    const message = payload as { threadId: string; event: LiveEvent };
    if (message.threadId === threadId) onEvent(message.event);
  });
}
