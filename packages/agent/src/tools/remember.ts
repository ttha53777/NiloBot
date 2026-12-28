import type { Memory } from "@nilobot/memory";
import { z } from "zod";
import { defineTool } from "./tool.js";

export const remember = (memory: Memory) =>
  defineTool({
    name: "remember",
    description:
      "Save one lasting fact about this business, its goals or the owner's preferences, so you know it in every future conversation. Do not save guesses, passing details, passwords or anything you already know.",
    input: z.object({
      fact: z.string().trim().min(1).max(500).describe("One short, complete sentence"),
      source: z
        .enum(["owner", "research"])
        .describe('"owner" only if the owner said it in this conversation, otherwise "research"'),
    }),
    effect: "internal",
    activity: "Making a note",
    run: async (fact, { companyId }) => {
      await memory.remember(companyId, fact);
      return "Saved";
    },
  });
