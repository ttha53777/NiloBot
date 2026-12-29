-- Company isolation (ADR-0014). The app signs in as `nilobot_app`, which sees only the rows of the
-- company that was chosen for the transaction, in `nilobot.company_id`. Without one it sees nothing.
--
-- A new business table needs a policy and grants in its own migration. A test fails without them.

-- Roles belong to the whole server, so another database may have made it, also just now. Looking
-- first lets an owner that may not make roles use one that was made for it.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'nilobot_app') THEN
    CREATE ROLE nilobot_app NOLOGIN;
  END IF;
EXCEPTION WHEN duplicate_object OR unique_violation THEN
  NULL;
END
$$;--> statement-breakpoint

ALTER TABLE "companies" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "spend_entries" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "website_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "website_pages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "website_findings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "connections" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_threads" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_runs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "agent_messages" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "company_facts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "ideas" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint

-- Null when no company was chosen, which matches no row. A setting that was used before on the same
-- connection is left empty instead of missing.
CREATE POLICY "company" ON "companies"
  USING (id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "spend_entries"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "website_checks"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "website_pages"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "website_findings"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "connections"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "agent_threads"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "agent_runs"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "agent_messages"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "company_facts"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "ideas"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "company" ON "audit_log"
  USING (company_id = nullif(current_setting('nilobot.company_id', true), '')::uuid);--> statement-breakpoint

-- Only what the code does. Locking a row (`for update`) needs a right to update one of its columns,
-- which is why companies and conversations have one. The spending cap is not it.
GRANT SELECT, UPDATE ("name") ON "companies" TO nilobot_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON "spend_entries", "agent_runs", "agent_messages", "company_facts"
  TO nilobot_app;--> statement-breakpoint
GRANT SELECT, INSERT ON "website_checks", "website_pages", "website_findings" TO nilobot_app;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON "connections", "ideas" TO nilobot_app;--> statement-breakpoint
GRANT SELECT, INSERT, DELETE, UPDATE ("created_at") ON "agent_threads" TO nilobot_app;--> statement-breakpoint
-- The log is only added to. Its details can be emptied, when an app is disconnected.
GRANT SELECT, INSERT, UPDATE ("detail") ON "audit_log" TO nilobot_app;--> statement-breakpoint

-- The only two things done across companies. They run with their owner's rights, and give back as
-- little as possible.
CREATE FUNCTION nilobot_waiting_messages()
RETURNS TABLE (message_id uuid, thread_id uuid, company_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  select distinct on (m.thread_id) m.id, m.thread_id, m.company_id
  from public.agent_messages m
  where m.position is null and not exists (
    select 1 from public.agent_runs r where r.thread_id = m.thread_id and r.status = 'running'
  )
  order by m.thread_id, m.arrival
$$;--> statement-breakpoint
CREATE FUNCTION nilobot_find_or_add_company(company_name text, website text)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE
  found_id uuid;
BEGIN
  IF website IS NULL THEN
    SELECT c.id INTO found_id FROM public.companies c WHERE c.name = company_name LIMIT 1;
  ELSE
    SELECT c.id INTO found_id FROM public.companies c WHERE c.website_url = website LIMIT 1;
  END IF;
  IF found_id IS NULL THEN
    INSERT INTO public.companies (name, website_url) VALUES (company_name, website)
      RETURNING id INTO found_id;
  END IF;
  RETURN found_id;
END
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION nilobot_waiting_messages(), nilobot_find_or_add_company(text, text)
  FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION nilobot_waiting_messages(), nilobot_find_or_add_company(text, text)
  TO nilobot_app;
