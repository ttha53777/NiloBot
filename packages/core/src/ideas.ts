/** What NiloBot does if the owner says yes. It is saved, shown and carried out word for word. */
export type IdeaAction =
  /** A draft in the owner's mailbox. It is never sent. */
  | { kind: "email_draft"; to: string; subject: string; body: string }
  /** Something only the owner can do. */
  | { kind: "advice"; text: string };
