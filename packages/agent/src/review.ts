// The daily review: NiloBot looks at the business without being asked. It leaves a message for the
// agent, as every other request does. What the owner sees is the idea, not the review.
import type { CompanyId } from "@nilobot/core";
import type { Db } from "@nilobot/db";
import { createPauseSwitch } from "@nilobot/policy";
import { defineWorkflow } from "@nilobot/runtime";
import { postMessage, startThread } from "./loop/conversation.js";
import { idFor } from "./stable-id.js";

const REVIEW = `This is your daily review. Nobody asked a question, and nobody reads your reply. Only an idea you save reaches the owner.

Look at everything there is. Then read past_ideas. If one thing clearly matters and it is not about something that was suggested before, whatever the owner answered, save it with suggest_idea. The same matter in other words is not new. If nothing new clearly matters, save nothing: silence is a good review.`;

export interface DailyReviewOptions {
  db: Db;
  /** Whether the company has anything to look at. Without it a review would only cost money. */
  hasSomething: (companyId: CompanyId) => Promise<boolean>;
  now?: () => Date;
}

/** However often it is started, a company gets one review a day (UTC). */
export function createDailyReview({
  db,
  hasSomething,
  now = () => new Date(),
}: DailyReviewOptions) {
  return defineWorkflow<null, void>("daily-review", async (ctx) => {
    const { companyId } = ctx;
    await ctx.step("ask", async () => {
      if (await createPauseSwitch(db).isPaused(companyId)) return;
      if (!(await hasSomething(companyId))) return;
      const day = now().toISOString().slice(0, 10);
      // A conversation per day: what was said yesterday would only cost money.
      const thread = await startThread(db, companyId, idFor(`${companyId}:review:${day}`));
      await postMessage(db, thread, REVIEW, { key: "review" });
    });
  });
}
