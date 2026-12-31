import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readDemoMail } from "./demo-mail.js";
import { writeDemo } from "./demo.js";

it("reads the restaurant's mail, with the same IDs on any day and over the end of a year", async () => {
  for (const today of ["2026-12-31T12:00:00Z", "2027-01-03T12:00:00Z"].map((d) => new Date(d))) {
    const folder = await mkdtemp(join(tmpdir(), "demo-mail-"));
    await writeDemo(folder, today);
    const { received, sent } = await readDemoMail(folder, today);
    const dana = received.find(({ from }) => from === "dana@whitfieldarch.example")!;
    expect(dana).toMatchObject({ id: "in-4", where: expect.stringContaining("in-4") as string });
    const midnight = Date.parse(`${today.toISOString().slice(0, 10)}T00:00:00Z`);
    expect(dana.at.getTime()).toBe(midnight - 4 * 86_400_000 + (11 * 60 + 23) * 60_000);
    expect(received).toHaveLength(7);
    expect(sent.map(({ to }) => to)).toEqual([
      "tom.reyes@mail.example",
      "accounts@greenleaf.example",
    ]);
  }
});
