ALTER TABLE "agent_messages" DROP CONSTRAINT "agent_messages_thread_id_agent_threads_id_fk";--> statement-breakpoint
ALTER TABLE "agent_messages" DROP CONSTRAINT "agent_messages_run_id_agent_runs_id_fk";--> statement-breakpoint
ALTER TABLE "agent_runs" DROP CONSTRAINT "agent_runs_thread_id_agent_threads_id_fk";--> statement-breakpoint
ALTER TABLE "website_findings" DROP CONSTRAINT "website_findings_check_id_website_checks_id_fk";--> statement-breakpoint
ALTER TABLE "website_pages" DROP CONSTRAINT "website_pages_check_id_website_checks_id_fk";--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_company_id" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "agent_threads" ADD CONSTRAINT "agent_threads_company_id" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "website_checks" ADD CONSTRAINT "website_checks_company_id" UNIQUE("company_id","id");--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "public"."agent_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_messages" ADD CONSTRAINT "agent_messages_run_fk" FOREIGN KEY ("company_id","run_id") REFERENCES "public"."agent_runs"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "agent_runs" ADD CONSTRAINT "agent_runs_thread_fk" FOREIGN KEY ("company_id","thread_id") REFERENCES "public"."agent_threads"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_findings" ADD CONSTRAINT "website_findings_check_fk" FOREIGN KEY ("company_id","check_id") REFERENCES "public"."website_checks"("company_id","id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "website_pages" ADD CONSTRAINT "website_pages_check_fk" FOREIGN KEY ("company_id","check_id") REFERENCES "public"."website_checks"("company_id","id") ON DELETE cascade ON UPDATE no action;
