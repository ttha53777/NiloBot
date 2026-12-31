/** What NiloBot does if the owner says yes. It is saved, shown and carried out word for word. */
export type IdeaAction =
  /** A draft in the owner's mailbox. It is never sent. */
  | { kind: "email_draft"; to: string; subject: string; body: string }
  /** Something only the owner can do. */
  | { kind: "advice"; text: string }
  /** Work that NiloBot keeps doing until the owner pauses it. Only our own code offers this. */
  | { kind: "repeat"; work: RepeatingKind };

/** `unanswered_customers`: write a reply for everyone who got no answer, as an idea of its own. */
export type RepeatingKind = "unanswered_customers";

/** Shows that something really happened, such as the ID of a draft that now exists. */
export interface Proof {
  where: "gmail" | "outbox" | "repeating_work";
  id: string;
}
