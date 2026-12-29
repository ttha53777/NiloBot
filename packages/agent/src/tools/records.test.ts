import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CompanyId } from "@nilobot/core";
import { beforeAll, expect, it } from "vitest";
import { recordsTool } from "./records.js";
import { createToolbox, type Toolbox } from "./tool.js";

const OWNER = "00000000-0000-4000-8000-00000000000a" as CompanyId;
const OTHER = "00000000-0000-4000-8000-00000000000b" as CompanyId;
let toolbox: Toolbox;

beforeAll(async () => {
  const folder = await mkdtemp(join(tmpdir(), "records-"));
  await writeFile(join(folder, "inbox.md"), "Dana asked");
  toolbox = createToolbox([recordsTool({ companyIds: [OWNER], folder })]);
});
const read = (name: string, companyId = OWNER) =>
  toolbox.call(
    { id: "1", name: "read_record", arguments: JSON.stringify({ name }) },
    { companyId, idempotencyKey: "k", signal: new AbortController().signal },
  );

it("reads a record by its name", async () => {
  expect(await read("inbox.md")).toBe("Dana asked");
});

it("reads nothing outside the folder, and says which records exist", async () => {
  for (const name of ["../secret", "/etc/hosts", "missing.md"]) {
    expect(await read(name)).toBe("Error: There is no such record. There are: inbox.md");
  }
});

it("is only for the companies it was made for", async () => {
  expect(await toolbox.offers("read_record", { companyId: OTHER, history: [] })).toBe(false);
  expect(await read("inbox.md", OTHER)).toMatch(/^Error/);
});
