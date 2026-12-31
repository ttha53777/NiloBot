ALTER TABLE "ideas" DROP CONSTRAINT "ideas_status";--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "paused_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ideas" ADD COLUMN "expires_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "ideas" ADD CONSTRAINT "ideas_status" CHECK ("ideas"."status" in ('proposed', 'declined', 'doing', 'done', 'failed', 'unknown', 'with_owner', 'expired'));--> statement-breakpoint
GRANT UPDATE ("paused_at") ON "companies" TO nilobot_app;--> statement-breakpoint
UPDATE "ideas" SET "expires_at" = now() + interval '14 days'
  WHERE "status" = 'proposed' AND "action" ->> 'kind' <> 'repeat';
