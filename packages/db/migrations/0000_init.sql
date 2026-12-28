CREATE TABLE "companies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"website_url" text NOT NULL,
	"monthly_spend_cap_micros" bigint DEFAULT 20000000 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "companies_cap_not_negative" CHECK ("companies"."monthly_spend_cap_micros" >= 0)
);
--> statement-breakpoint
CREATE TABLE "spend_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"company_id" uuid NOT NULL,
	"key" text NOT NULL,
	"purpose" text NOT NULL,
	"status" text NOT NULL,
	"amount_micros" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "spend_entries_company_key" UNIQUE("company_id","key"),
	CONSTRAINT "spend_entries_amount_not_negative" CHECK ("spend_entries"."amount_micros" >= 0),
	CONSTRAINT "spend_entries_status" CHECK ("spend_entries"."status" in ('reserved', 'settled', 'released'))
);
--> statement-breakpoint
ALTER TABLE "spend_entries" ADD CONSTRAINT "spend_entries_company_id_companies_id_fk" FOREIGN KEY ("company_id") REFERENCES "public"."companies"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "spend_entries_company_created" ON "spend_entries" USING btree ("company_id","created_at");