CREATE TABLE "demo_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"to" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "demo_outbox_company_key" UNIQUE("company_id","key")
);
--> statement-breakpoint
ALTER TABLE "ideas" DROP CONSTRAINT "ideas_status";--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "proof" jsonb;--> statement-breakpoint
ALTER TABLE "spend_entries" ADD COLUMN "run_id" uuid;--> statement-breakpoint
ALTER TABLE "demo_outbox" ADD CONSTRAINT "demo_outbox_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "spend_entries_company_run" ON "spend_entries" USING btree ("company_id","run_id");--> statement-breakpoint
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_status" CHECK ("ideas"."status" in ('proposed', 'declined', 'doing', 'done', 'failed', 'unknown', 'with_owner'));--> statement-breakpoint
ALTER TABLE "demo_outbox" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY "company" ON "demo_outbox"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
GRANT SELECT, INSERT ON "demo_outbox" TO nilobot_app;
