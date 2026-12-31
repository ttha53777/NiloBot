// Who wrote to the business and got no answer. Plain code, so looking costs nothing. Whether a
// message really needs an answer is for the agent to judge.

export interface ReceivedMail {
  /** Stays the same whenever the mailbox is read. */
  id: string;
  /** An email address. */
  from: string;
  at: Date;
  /** How the agent finds this message. Never put the sender's own words in here. */
  where: string;
}

export interface Mailbox {
  received: ReceivedMail[];
  sent: { to: string; at: Date }[];
}

const DAY_MS = 86_400_000;
const WAITED_MS = DAY_MS;
/** An answer to anything older would only be strange. */
const TOO_OLD_MS = 14 * DAY_MS;
const MACHINE =
  /^(no-?reply|do-?not-?reply|news|newsletter|notifications?|mailer-daemon|postmaster)([+.-].*)?@/;

/** At most one message per person, the newest. Who waited longest comes first. */
export function findUnanswered(
  { received, sent }: Mailbox,
  /** IDs of messages that were dealt with before. */
  seen: ReadonlySet<string>,
  now: Date,
): ReceivedMail[] {
  const byPerson = new Map<string, ReceivedMail[]>();
  for (const mail of received) {
    const person = mail.from.toLowerCase();
    if (MACHINE.test(person)) continue;
    byPerson.set(person, [...(byPerson.get(person) ?? []), mail]);
  }

  const waiting: { since: number; newest: ReceivedMail }[] = [];
  for (const [person, mails] of byPerson) {
    const settledAt = Math.max(
      now.getTime() - TOO_OLD_MS,
      ...sent.filter(({ to }) => to.toLowerCase() === person).map(({ at }) => at.getTime()),
      ...mails.filter(({ id }) => seen.has(id)).map(({ at }) => at.getTime()),
    );
    const open = mails
      .filter(({ at }) => at.getTime() > settledAt)
      .sort((a, b) => a.at.getTime() - b.at.getTime());
    const [oldest] = open;
    if (oldest && now.getTime() - oldest.at.getTime() >= WAITED_MS) {
      waiting.push({ since: oldest.at.getTime(), newest: open.at(-1)! });
    }
  }
  return waiting.sort((a, b) => a.since - b.since).map(({ newest }) => newest);
}
