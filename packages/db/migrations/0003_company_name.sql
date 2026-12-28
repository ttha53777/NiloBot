ALTER TABLE "companies" ALTER COLUMN "website_url" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "companies" ADD COLUMN "name" text;--> statement-breakpoint
-- Until now the website was all we knew a company by.
UPDATE "companies" SET "name" = "website_url";--> statement-breakpoint
ALTER TABLE "companies" ALTER COLUMN "name" SET NOT NULL;
