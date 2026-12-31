import { createHash } from "node:crypto";

/** The same name always gives the same ID. */
export function idFor(name: string): string {
  const hex = createHash("sha256").update(name).digest("hex");
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    `8${hex.slice(13, 16)}`, // Version 8: made in our own way.
    `8${hex.slice(17, 20)}`,
    hex.slice(20, 32),
  ].join("-");
}
