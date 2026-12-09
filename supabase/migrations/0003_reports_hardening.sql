-- Reports hardening.
--
--  * Adding a report checks the shareable link password with Red61. A new
--    rate limit (claim_report_add_attempt) allows 5 tries per account per
--    10 minutes, so the form can't be used to guess passwords.
--  * Users can no longer insert reports directly: the web app inserts with
--    the service role after Red61 accepted the details. The fair-use cap in
--    enforce_report_user_writes now applies to every insert, whoever makes
--    it. Report ids can't be changed (stored passwords are encrypted bound
--    to the id).
--  * Telegram link tokens are written by the server only, so users can't
--    pick their own token or expiry.
--  * The "connected" message for a report and channel is claimed before
--    it's queued (claim_report_added), at most once a minute.
--
-- Same rules as 0001: every function is revoked from public, anon and
-- authenticated, and granted to service_role where the server calls it.

-- ---------------------------------------------------------------------------
-- Add-report rate limit
-- ---------------------------------------------------------------------------

-- One row per Red61 check made while adding a report. Rows older than the
-- window are deleted by the claim. Service role only.
create table public.report_add_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index report_add_attempts_user_idx on public.report_add_attempts (user_id, attempted_at);

alter table public.report_add_attempts enable row level security;
revoke all on public.report_add_attempts from anon, authenticated;
grant all on public.report_add_attempts to service_role;

-- Claims one add-report attempt for the user: at most p_max_attempts in any
-- p_window_seconds, counted with the database clock. Returns 0 when
-- claimed, otherwise the seconds until the oldest attempt leaves the
-- window. The lock serialises claims for one user, so two at once can't
-- both take the last slot.
create function public.claim_report_add_attempt(
  p_user_id uuid,
  p_max_attempts integer default 5,
  p_window_seconds integer default 600
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('report_add_attempts:' || p_user_id::text));

  delete from public.report_add_attempts a
  where a.user_id = p_user_id
    and a.attempted_at <= now() - make_interval(secs => p_window_seconds);

  select count(*), min(a.attempted_at)
  into v_count, v_oldest
  from public.report_add_attempts a
  where a.user_id = p_user_id;

  if v_count >= greatest(p_max_attempts, 1) then
    return greatest(
      1,
      ceil(extract(epoch from (v_oldest + make_interval(secs => p_window_seconds) - now())))::integer
    );
  end if;

  insert into public.report_add_attempts (user_id) values (p_user_id);
  return 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reports: server-only inserts, cap on every insert
-- ---------------------------------------------------------------------------

drop policy if exists reports_insert_own on public.reports;
revoke insert on public.reports from anon, authenticated;

-- As in 0001, except:
--  * the fair-use cap (and its lock) runs for every INSERT, including the
--    service role's, checked against new.user_id;
--  * the report id is a protected field.
create or replace function public.enforce_report_user_writes()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_limit integer;
  v_count integer;
begin
  -- A new password (only the server's re-enter flow can write one) means
  -- the old rejection no longer applies. Runs for every role.
  if tg_op = 'UPDATE'
     and new.red61_password_encrypted is distinct from old.red61_password_encrypted
     and new.credentials_invalid_at is not distinct from old.credentials_invalid_at
  then
    new.credentials_invalid_at := null;
  end if;

  -- "Every day" reports store nothing about their figures. Runs for every
  -- role, so switching mode from the user's own client isn't rejected for
  -- touching the (protected) fingerprint.
  if new.daily_update_mode = 'every_day' then
    new.last_sent_fingerprint := null;
  end if;

  if tg_op = 'INSERT' then
    -- Fair-use cap, for every role: reports are inserted by the server
    -- (service role) on the user's behalf. The lock serialises concurrent
    -- inserts for one user so two at once can't both pass the count.
    -- Paused reports count too.
    perform pg_advisory_xact_lock(hashtext(new.user_id::text));

    select coalesce(
      (select o.max_reports from public.account_overrides o where o.user_id = new.user_id),
      10
    ) into v_limit;

    select count(*) into v_count from public.reports r where r.user_id = new.user_id;

    if v_count >= v_limit then
      raise exception 'Report limit reached' using errcode = 'P0001', hint = 'report_limit';
    end if;
  end if;

  -- Service-role and other server-side writes bypass the rest.
  if auth.uid() is null then
    return new;
  end if;

  if auth.uid() <> new.user_id then
    raise exception 'Cannot modify another user''s report';
  end if;

  if tg_op = 'INSERT' then
    -- Users have no INSERT grant or policy any more; kept as a second line
    -- in case one is added back. Server-only columns: only the service role
    -- may set them.
    new.last_checked_at := null;
    new.last_daily_check_at := null;
    new.last_check_error := null;
    new.credentials_invalid_at := null;
    new.last_sent_fingerprint := null;
    new.daily_claimed_at := null;
    new.daily_completed_at := null;
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.id is distinct from old.id
       or new.shareable_link is distinct from old.shareable_link
       or new.red61_username is distinct from old.red61_username
       or new.red61_password_encrypted is distinct from old.red61_password_encrypted
       or new.num_events is distinct from old.num_events
       or new.num_venues is distinct from old.num_venues
       or new.currency_code is distinct from old.currency_code
       or new.currency_symbol is distinct from old.currency_symbol
       or new.last_checked_at is distinct from old.last_checked_at
       or new.last_check_error is distinct from old.last_check_error
       or new.last_daily_check_at is distinct from old.last_daily_check_at
       or new.credentials_invalid_at is distinct from old.credentials_invalid_at
       or new.daily_claimed_at is distinct from old.daily_claimed_at
       or new.daily_completed_at is distinct from old.daily_completed_at
       or (
         new.last_sent_fingerprint is distinct from old.last_sent_fingerprint
         -- Allowed only as the every_day clearing above.
         and not (new.last_sent_fingerprint is null and new.daily_update_mode = 'every_day')
       )
    then
      raise exception 'Cannot modify protected report fields';
    end if;

    -- push_enabled, telegram_enabled, daily_update_mode, the schedule and
    -- pausing are the user's choice.
    return new;
  end if;

  return new;
end;
$$;

revoke execute on function public.enforce_report_user_writes() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Telegram link tokens: server only
-- ---------------------------------------------------------------------------

-- The web app writes and deletes tokens with the service role, and the bot
-- reads them with it. Nothing reads them with the user's token.
drop policy if exists telegram_link_tokens_select_own on public.telegram_link_tokens;
drop policy if exists telegram_link_tokens_insert_own on public.telegram_link_tokens;
drop policy if exists telegram_link_tokens_update_own on public.telegram_link_tokens;
drop policy if exists telegram_link_tokens_delete_own on public.telegram_link_tokens;
revoke all on public.telegram_link_tokens from anon, authenticated;
grant all on public.telegram_link_tokens to service_role;

-- ---------------------------------------------------------------------------
-- "Connected" message claims
-- ---------------------------------------------------------------------------

-- When the web app last queued the "connected" message for a report and
-- channel. Ingest's message_log row says whether it went; this only stops
-- repeat requests queueing it many times before that row exists.
-- Service role only.
create table public.report_added_claims (
  report_id uuid not null references public.reports (id) on delete cascade,
  channel text not null check (channel in ('push', 'telegram')),
  queued_at timestamptz not null default now(),
  primary key (report_id, channel)
);

alter table public.report_added_claims enable row level security;
revoke all on public.report_added_claims from anon, authenticated;
grant all on public.report_added_claims to service_role;

-- Claims the "connected" message for one report and channel: true at most
-- once per p_min_interval_seconds, with the database clock. False when
-- another request claimed it recently or the report doesn't exist.
create function public.claim_report_added(
  p_report_id uuid,
  p_channel text,
  p_min_interval_seconds integer default 60
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_claimed uuid;
begin
  if p_channel not in ('push', 'telegram') then
    return false;
  end if;

  if not exists (select 1 from public.reports r where r.id = p_report_id) then
    return false;
  end if;

  insert into public.report_added_claims as c (report_id, channel, queued_at)
  values (p_report_id, p_channel, now())
  on conflict (report_id, channel) do update
  set queued_at = excluded.queued_at
  where c.queued_at <= now() - make_interval(secs => p_min_interval_seconds)
  returning c.report_id into v_claimed;

  return v_claimed is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.claim_report_add_attempt(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_report_add_attempt(uuid, integer, integer) to service_role;

revoke execute on function public.claim_report_added(uuid, text, integer) from public, anon, authenticated;
grant execute on function public.claim_report_added(uuid, text, integer) to service_role;
