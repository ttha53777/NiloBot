import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { CompanyId } from "@nilobot/core";
import { z } from "zod";
import { defineTool, ToolError } from "./tool.js";

/** Reads records from a folder, for these companies only. For our own loop: Hermes has the folder itself. */
export const recordsTool = ({ companyIds, folder }: { companyIds: CompanyId[]; folder: string }) =>
  defineTool({
    name: "read_record",
    description: "Read one of the business's records, by its file name.",
    input: z.object({ name: z.string().max(200) }),
    effect: "read",
    activity: "Looking things up",
    available: ({ companyId }) => companyIds.includes(companyId),
    async run({ name }, { companyId }) {
      if (!companyIds.includes(companyId)) throw new ToolError("There are no records.");
      const names = await readdir(folder);
      // Only names from the list, so a name can never lead out of the folder.
      if (!names.includes(name)) {
        throw new ToolError(`There is no such record. There are: ${names.join(", ")}`);
      }
      return readFile(join(folder, name), "utf8");
    },
  });
