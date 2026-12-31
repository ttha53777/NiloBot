// The made-up restaurant's inbox.md and sent.md as a mailbox.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Mailbox } from "@nilobot/agent";

export async function readDemoMail(folder: string, now: Date): Promise<Mailbox> {
  const [inbox, sent] = await Promise.all(
    ["inbox.md", "sent.md"].map((name) => readFile(join(folder, name), "utf8")),
  );
  return {
    received: parse(inbox!, now).map(({ at, address, id }) => {
      if (!id) throw new Error(`A message in the demo's inbox has no Id: ${address}`);
      return { id, from: address, at, where: `the record inbox.md, under "Id: ${id}"` };
    }),
    sent: parse(sent!, now).map(({ at, address }) => ({ to: address, at })),
  };
}

/** Headings look like "## Dec 25, 11:23, Dana Whitfield <dana@whitfieldarch.example>". */
function parse(text: string, now: Date) {
  return text
    .split(/^## /m)
    .slice(1)
    .map((part) => {
      const [, day, time, address] =
        /^(\w{3} \d{1,2}), (\d{2}:\d{2}), .*<([^<>\s]+@[^<>\s]+)>$/m.exec(part) ?? [];
      if (!day || !time || !address) {
        throw new Error(`Not a message for the demo: ${part.split("\n")[0]}`);
      }
      const inYear = (year: number) => new Date(`${day}, ${year} ${time} UTC`);
      const thisYear = inYear(now.getUTCFullYear());
      // Headings have no year. More than a day ahead means it was last year.
      const isAhead = thisYear.getTime() - now.getTime() > 86_400_000;
      return {
        at: isAhead ? inYear(now.getUTCFullYear() - 1) : thisYear,
        address,
        id: /^Id: (\S+)$/m.exec(part)?.[1],
      };
    });
}
