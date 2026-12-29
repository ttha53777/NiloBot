// What NiloBot has to work with for one company. Agents get this at the start of every run. Without
// it, Hermes once searched its own system for connected apps for twelve minutes.
export interface Available {
  /** Names the owner would recognize, such as "Gmail". */
  apps: string[];
  /** File names. */
  records: string[];
  /** How to get at the records, such as "in /opt/business". */
  recordsAt: string;
}

export function describeSituation({ apps, records, recordsAt }: Available): string {
  return [
    "What you have for this business right now:",
    `- Connected apps: ${apps.join(", ") || "none"}.`,
    records.length > 0
      ? `- Business records, ${recordsAt}: ${records.join(", ")}.`
      : "- Business records: none.",
    "This list is complete, so do not search for more. If the work needs something that is not on it, say so in your reply and go on with what you have.",
  ].join("\n");
}
