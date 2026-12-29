import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { fillIn, usesDemo, writeDemo } from "./demo.js";

const NOON = new Date("2026-12-28T12:00:00Z");

it("counts dates from today, also over the end of a year", () => {
  const text = "{{-4 short}} | {{0 iso}} | {{+2 day}} | {{+12 full}} | {{-9 weekday}}";
  expect(fillIn(text, NOON)).toBe(
    "Dec 24 | 2026-12-28 | December 30 | Saturday, January 9 | Saturday",
  );
});

it("refuses a date it does not understand", () => {
  expect(() => fillIn("{{tomorrow}}", NOON)).toThrow(/tomorrow/);
});

it("writes the same problems for any day", async () => {
  for (const today of [NOON, new Date("2027-06-01T12:00:00Z")]) {
    const folder = join(await mkdtemp(join(tmpdir(), "demo-")), "demo");
    await writeDemo(folder, today);
    const text = await Promise.all(
      (await readdir(folder)).map((name) => readFile(join(folder, name), "utf8")),
    );
    expect(text).toHaveLength(5);
    expect(text.join()).not.toContain("{{");
    const day = (offset: number) =>
      new Date(today.getTime() + offset * 86_400_000).toISOString().slice(0, 10);
    const bookings = text.find((file) => file.startsWith("date,time"))!.split("\n");
    const guests = bookings
      .filter((row) => row.startsWith(day(3)))
      .reduce((sum, row) => sum + Number(row.split(",")[3]), 0);
    expect(guests).toBe(56);
  }
});

it("never writes among files that are not the demo's", async () => {
  const folder = await mkdtemp(join(tmpdir(), "demo-"));
  await writeFile(join(folder, "real-customers.csv"), "private");
  await expect(writeDemo(folder, NOON)).rejects.toThrow(/real-customers.csv/);
  expect(await readdir(folder)).toEqual(["real-customers.csv"]);
});

it("is on only for exactly the demo's folder", () => {
  expect(usesDemo({ HERMES_FILES: "./.data/demo" })).toBe(true);
  for (const other of ["", "./.data", "./.data/demo/", "./records"]) {
    expect(usesDemo({ HERMES_FILES: other })).toBe(false);
  }
});
