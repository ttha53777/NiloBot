import type { Memory } from "@nilobot/memory";
import { z } from "zod";
import { defineTool } from "./tool.js";

/** For Hermes. Our own loop puts the facts in every conversation. */
export const companyFactsTool = (memory: Memory) =>
  defineTool({
    name: "company_facts",
    description:
      "What is known about this business, its goals and the owner's preferences. Read it at the start of every conversation.",
    input: z.object({}),
    effect: "read",
    activity: "Checking my notes",
    run: (_, { companyId }) => memory.facts(companyId),
  });
