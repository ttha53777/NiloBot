import { z } from "zod";
import type { Ideas } from "../ideas.js";
import { defineTool, ToolError } from "./tool.js";

// The owner decides from what the screen shows, so nothing may hide in it: no control characters,
// and none that are invisible or change the direction of text.
const HIDDEN = /[\p{Cc}\p{Cf}\p{Co}\p{Cn}\u2028\u2029]/gu;
const line = (max: number) =>
  z
    .string()
    .max(max)
    .transform((text) => text.replace(/\s+/g, " ").replace(HIDDEN, "").trim())
    .pipe(z.string().min(1));
const paragraphs = (max: number) =>
  z
    .string()
    .max(max)
    .transform((text) =>
      text
        .replace(/\r\n?/g, "\n")
        .split("\n")
        .map((part) => part.replace(/\t/g, " ").replace(HIDDEN, "").trimEnd())
        .join("\n")
        .trim(),
    )
    .pipe(z.string().min(1));

export const ideaTools = (ideas: Ideas) => [
  defineTool({
    name: "past_ideas",
    description:
      "List the ideas the owner already got and what they answered. Look here before you suggest something.",
    input: z.object({}),
    effect: "read",
    activity: "Checking my notes",
    run: (_, { companyId }) => ideas.past(companyId),
  }),
  defineTool({
    name: "suggest_idea",
    description:
      "Suggest one thing worth doing for the business. The owner sees it with a yes and a no. On a yes NiloBot does it exactly as written here, so write the final version, without blanks to fill in. Only for things that clearly matter: money, customers, or something about to go wrong.",
    input: z.object({
      topic: z
        .string()
        .regex(/^[a-z0-9-]{3,80}$/)
        .describe('What it is about, such as "greenleaf-invoice-1042". One idea per topic, ever'),
      noticed: line(300).describe("What you noticed, in one plain sentence"),
      evidence: line(500).describe("Where you saw it, with the numbers, names and dates"),
      why: line(300).describe("Why it matters for the business, in one plain sentence"),
      useful_until: z.iso
        .date()
        .optional()
        .describe(
          "The last day on which a yes still helps, as YYYY-MM-DD, such as the day a customer decides. Leave it out if there is no deadline",
        ),
      action: z.discriminatedUnion("kind", [
        z.object({
          kind: z
            .literal("email_draft")
            .describe(
              "An email from the owner to someone else, kept as a draft in the owner's mailbox",
            ),
          to: z
            .email()
            .max(200)
            .describe("Who gets the email, such as the customer. Not the owner"),
          subject: line(200),
          body: paragraphs(5_000).describe(
            "The finished email as plain text, written as the owner",
          ),
        }),
        z.object({
          kind: z.literal("advice").describe("Something only the owner can do"),
          text: paragraphs(1_000),
        }),
      ]),
    }),
    effect: "internal",
    activity: "Writing down an idea",
    tellOwner: "I have saved one idea for you. It is waiting for your yes or no.",
    run: async ({ useful_until: usefulUntil, ...idea }, { companyId, runId }) => {
      switch (await ideas.suggest(companyId, { ...idea, usefulUntil }, runId)) {
        case "saved":
          return "Saved. The owner will see it. Nothing has been done yet.";
        case "known":
          throw new ToolError("This topic was suggested before. Do not suggest it again.");
        case "one-per-run":
          throw new ToolError("You already saved one idea now. Mention the rest in your reply.");
        case "too-late":
          throw new ToolError("That day has passed, so the owner can do nothing with it any more.");
        case "wrong-recipient":
          throw new ToolError(
            "This work is about one person's message, so the email may only go to that person. Use the address you were given.",
          );
        case "too-many":
          throw new ToolError("The owner has enough ideas waiting. Suggest nothing for now.");
      }
    },
  }),
];
