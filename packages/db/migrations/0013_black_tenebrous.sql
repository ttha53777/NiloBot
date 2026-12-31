CREATE TABLE "repeating_items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"work_id" uuid NOT NULL,
	"item" text NOT NULL,
	"thread_id" uuid,
	"tries" integer DEFAULT 1 NOT NULL,
	"tried_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repeating_items_work_item" UNIQUE("work_id","item")
);
--> statement-breakpoint
CREATE TABLE "repeating_work" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "repeating_work_company_id" UNIQUE("company_id","id"),
	CONSTRAINT "repeating_work_company_kind" UNIQUE("company_id","kind"),
	CONSTRAINT "repeating_work_kind" CHECK ("repeating_work"."kind" in ('unanswered_customers')),
	CONSTRAINT "repeating_work_status" CHECK ("repeating_work"."status" in ('active', 'paused'))
);
--> statement-breakpoint
ALTER TABLE "repeating_items" ADD CONSTRAINT "repeating_items_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repeating_items" ADD CONSTRAINT "repeating_items_work_fk" FOREIGN KEY ("company_id","work_id") REFERENCES "public"."repeating_work"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repeating_work" ADD CONSTRAINT "repeating_work_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "repeating_work" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "company" ON "repeating_work"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "repeating_work" TO nilobot_app;--> statement-breakpoint
ALTER TABLE "repeating_items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "company" ON "repeating_items"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "repeating_items" TO nilobot_app;
