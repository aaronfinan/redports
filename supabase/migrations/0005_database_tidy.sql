-- Database tidy-up after the security review.
--
--  * Table privileges cut down to what row level security already allows.
--    Supabase grants anon and authenticated everything on new tables by
--    default, and only the policies stopped them. Now the grants match the
--    policies, so a missing or loose policy on a future change can't open a
--    table up. Nothing the app does changes: every privilege removed here
--    had no policy behind it.
--  * Users see only max_reports on their account override, not the reason
--    an admin wrote or who applied it.
--  * profiles.email follows auth.users when someone changes their address.
--  * The "turn on row level security for every new table" safety net that
--    was added in the dashboard is now part of the schema.
--  * Policies call (select auth.uid()) so Postgres works it out once per
--    query, not once per row.
--
-- Runs after 0002 (two-factor policies) and 0003 (server-only report and
-- Telegram token writes).

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

-- anon: nothing in public. Signed-out pages never touch the database.
revoke all on all tables in schema public from anon;
alter default privileges for role postgres in schema public revoke all on tables from anon;

-- authenticated: start from nothing on the tables below, then grant back
-- exactly what a policy allows. push_subscriptions is left as it is (it
-- already has column-level select and delete only), and the service-only
-- tables from 0003 already have nothing.
revoke all on
  public.account_overrides,
  public.broadcast_deliveries,
  public.broadcasts,
  public.instances,
  public.message_log,
  public.monthly_tips,
  public.profiles,
  public.reports,
  public.stripe_events,
  public.telegram_link_tokens,
  public.tg_conversation_state,
  public.tips
from authenticated;

grant select on public.instances to authenticated;
grant select on public.message_log to authenticated;
grant select on public.tips to authenticated;
grant select on public.monthly_tips to authenticated;

-- Own profile: read it, and change only the two notification choices.
grant select on public.profiles to authenticated;
grant update (notify_show_sold, notify_show_gross) on public.profiles to authenticated;

-- Own reports: read, update (enforce_report_user_writes guards the
-- protected columns) and delete. Inserts are server-only since 0003.
grant select, update, delete on public.reports to authenticated;

-- Own report limit only, not the admin's reason or name.
grant select (user_id, max_reports) on public.account_overrides to authenticated;

-- ---------------------------------------------------------------------------
-- profiles.email follows the sign-in address
-- ---------------------------------------------------------------------------

create function public.sync_profile_email()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles
  set email = new.email
  where id = new.id;
  return new;
end;
$$;

revoke execute on function public.sync_profile_email() from public, anon, authenticated;

create trigger on_auth_user_email_changed
  after update of email on auth.users
  for each row
  when (new.email is distinct from old.email)
  execute function public.sync_profile_email();

-- Catch up anyone who changed address before this trigger existed.
update public.profiles p
set email = u.email
from auth.users u
where u.id = p.id
  and p.email is distinct from u.email;

-- ---------------------------------------------------------------------------
-- Row level security on every new table
-- ---------------------------------------------------------------------------

-- Same as the function Supabase's dashboard added to the live project.
create or replace function public.rls_auto_enable()
returns event_trigger
language plpgsql
security definer
set search_path = 'pg_catalog'
as $$
declare
  cmd record;
  tbl name;
begin
  for cmd in
    select *
    from pg_event_trigger_ddl_commands()
    where command_tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      and object_type in ('table', 'partitioned table')
  loop
    if cmd.schema_name = 'public' then
      begin
        select c.relname into tbl from pg_catalog.pg_class c where c.oid = cmd.objid;
        execute format('alter table if exists %I.%I enable row level security', cmd.schema_name, tbl);
        raise log 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      exception
        when others then
          raise log 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      end;
    end if;
  end loop;
end;
$$;

revoke execute on function public.rls_auto_enable() from public, anon, authenticated;

do $$
begin
  if not exists (select 1 from pg_event_trigger where evtname = 'ensure_rls') then
    create event trigger ensure_rls
      on ddl_command_end
      when tag in ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      execute function public.rls_auto_enable();
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Policies: auth.uid() once per query
-- ---------------------------------------------------------------------------

alter policy account_overrides_select_own on public.account_overrides
  using ((select auth.uid()) = user_id);
alter policy message_log_select_own on public.message_log
  using ((select auth.uid()) = user_id);
alter policy monthly_tips_select_own on public.monthly_tips
  using ((select auth.uid()) = user_id);
alter policy tips_select_own on public.tips
  using ((select auth.uid()) = user_id);
alter policy profiles_select_own on public.profiles
  using ((select auth.uid()) = id);
alter policy profiles_update_own on public.profiles
  using ((select auth.uid()) = id);
alter policy push_subscriptions_select_own on public.push_subscriptions
  using ((select auth.uid()) = user_id);
alter policy push_subscriptions_delete_own on public.push_subscriptions
  using ((select auth.uid()) = user_id);
alter policy reports_select_own on public.reports
  using ((select auth.uid()) = user_id);
alter policy reports_update_own on public.reports
  using ((select auth.uid()) = user_id);
alter policy reports_delete_own on public.reports
  using ((select auth.uid()) = user_id);
