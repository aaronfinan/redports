-- Daily updates for shared reports.
--
--  * Someone a report is shared with chooses their own daily update for it:
--    channels, time, time zone and mode. These live on their report_shares
--    row, next to that row's own daily-send state (claim, back-off,
--    fingerprint), the same columns and rules as on reports (0001, 0004).
--    The owner's settings stay on reports, untouched.
--  * report_shares_due_daily is the recipients' version of
--    reports_due_daily: the report's link and credentials with the
--    recipient's settings and channels. Server only.
--  * The send still fetches with the owner's shareable link login. A
--    rejected password stops every send for the report, the owner's and
--    every recipient's (credentials_invalid_at on reports).

alter table public.report_shares
  add column push_enabled boolean not null default false,
  add column telegram_enabled boolean not null default false,
  add column daily_updates boolean not null default false,
  add column daily_update_time time not null default '06:00',
  add column daily_update_timezone text not null default 'UTC'
    check (char_length(daily_update_timezone) between 1 and 64),
  add column daily_update_mode text not null default 'every_day'
    check (daily_update_mode in ('every_day', 'on_change')),
  add column last_sent_fingerprint text check (char_length(last_sent_fingerprint) <= 80),
  add column last_daily_check_at timestamptz,
  add column last_check_error text,
  add column daily_claimed_at timestamptz,
  add column daily_completed_at timestamptz,
  add column daily_attempts integer not null default 0 check (daily_attempts >= 0),
  add column daily_next_attempt_at timestamptz,
  add constraint report_shares_daily_update_time_slot
    check (extract(epoch from daily_update_time) % 900 = 0);

comment on column public.report_shares.daily_updates is
  'The recipient''s own daily update for this shared report. Settings columns are recipient-writable; the rest is server-only.';
comment on column public.report_shares.last_sent_fingerprint is
  'v1: + HMAC of the figures last sent to this recipient, for on_change. No figures. Server-only.';

create index report_shares_daily_updates_idx on public.report_shares (daily_updates) where daily_updates = true;

-- The recipient changes their own settings, and nothing else. The owner
-- can't change them (no update policy for the owner).
create policy report_shares_update_own on public.report_shares
  for update to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

grant update (
  push_enabled, telegram_enabled, daily_updates,
  daily_update_time, daily_update_timezone, daily_update_mode
) on public.report_shares to authenticated;

-- ---------------------------------------------------------------------------
-- Back-off and fingerprint housekeeping
-- ---------------------------------------------------------------------------

-- As reports_daily_backoff (0004): a finished day, or switching daily
-- updates off or on, starts the attempt count again. Switching to "Every
-- day" deletes the fingerprint, as on reports.
create function public.report_shares_daily_state()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if (new.daily_completed_at is not null and new.daily_completed_at is distinct from old.daily_completed_at)
     or new.daily_updates is distinct from old.daily_updates
  then
    new.daily_attempts := 0;
    new.daily_next_attempt_at := null;
  end if;
  if new.daily_update_mode = 'every_day' then
    new.last_sent_fingerprint := null;
  end if;
  return new;
end;
$$;

create trigger report_shares_daily_state
  before update on public.report_shares
  for each row
  execute function public.report_shares_daily_state();

-- ---------------------------------------------------------------------------
-- The recipients' daily-send view
-- ---------------------------------------------------------------------------

-- Same columns the Worker reads from reports_due_daily, with id the
-- report's and user_id the recipient's.
create view public.report_shares_due_daily
with (security_invoker = true)
as
select
  r.id,
  s.user_id,
  r.name,
  r.shareable_link,
  r.red61_username,
  r.red61_password_encrypted,
  s.created_at,
  s.daily_update_time,
  s.daily_update_timezone,
  s.daily_update_mode,
  s.last_sent_fingerprint,
  s.last_daily_check_at,
  s.daily_completed_at,
  s.daily_next_attempt_at,
  s.push_enabled,
  s.telegram_enabled,
  p.telegram_chat_id,
  p.telegram_linked_at,
  p.notify_show_sold,
  p.notify_show_gross,
  exists (
    select 1 from public.push_subscriptions ps where ps.user_id = s.user_id
  ) as has_push_device
from public.report_shares s
join public.reports r on r.id = s.report_id
join public.profiles p on p.id = s.user_id
where r.is_active = true
  and r.credentials_invalid_at is null
  and s.daily_updates = true
  and (
    s.push_enabled = true
    or (
      s.telegram_enabled = true
      and p.telegram_chat_id is not null
      and p.telegram_linked_at is not null
    )
  );

revoke all on public.report_shares_due_daily from anon, authenticated;
grant select on public.report_shares_due_daily to service_role;

-- ---------------------------------------------------------------------------
-- Claim and back-off, as claim_daily_check and defer_daily_check (0004)
-- ---------------------------------------------------------------------------

create function public.claim_share_daily_check(p_report_id uuid, p_user_id uuid)
returns timestamptz
language plpgsql
set search_path = ''
as $$
declare
  v_tz text;
  v_offset interval;
  v_today date;
  v_claim timestamptz;
begin
  select
    coalesce(nullif(s.daily_update_timezone, ''), 'UTC'),
    s.daily_update_time - time '00:00'
  into v_tz, v_offset
  from public.report_shares s
  where s.report_id = p_report_id and s.user_id = p_user_id;

  if not found then
    return null;
  end if;

  begin
    v_today := ((now() at time zone v_tz) - v_offset)::date;
  exception when others then
    v_tz := 'UTC';
    v_today := ((now() at time zone 'UTC') - v_offset)::date;
  end;

  update public.report_shares s
  set
    daily_claimed_at = now(),
    daily_attempts = case
      when s.daily_next_attempt_at < now() - interval '12 hours' then 0
      else s.daily_attempts
    end,
    daily_next_attempt_at = case
      when s.daily_next_attempt_at < now() - interval '12 hours' then null
      else s.daily_next_attempt_at
    end
  where s.report_id = p_report_id and s.user_id = p_user_id
    and (
      s.daily_completed_at is null
      or ((s.daily_completed_at at time zone v_tz) - v_offset)::date < v_today
    )
    and (
      s.daily_claimed_at is null
      or s.daily_claimed_at <= now() - interval '30 minutes'
      or (s.daily_completed_at is not null and s.daily_completed_at >= s.daily_claimed_at)
    )
    and (
      s.daily_next_attempt_at is null
      or s.daily_next_attempt_at <= now()
    )
  returning s.daily_claimed_at into v_claim;

  return v_claim;
end;
$$;

create function public.defer_share_daily_check(
  p_report_id uuid,
  p_user_id uuid,
  p_claim timestamptz,
  p_error text
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_attempts integer;
begin
  select s.daily_attempts + 1
  into v_attempts
  from public.report_shares s
  where s.report_id = p_report_id and s.user_id = p_user_id
    and s.daily_claimed_at = p_claim
  for update;

  if not found then
    return null;
  end if;

  if v_attempts >= 4 then
    update public.report_shares s
    set
      daily_completed_at = now(),
      last_daily_check_at = now(),
      last_check_error = p_error
    where s.report_id = p_report_id and s.user_id = p_user_id;
    return 'exhausted';
  end if;

  update public.report_shares s
  set
    daily_claimed_at = null,
    daily_attempts = v_attempts,
    daily_next_attempt_at = now() + case v_attempts
      when 1 then interval '10 minutes'
      when 2 then interval '1 hour'
      else interval '3 hours'
    end,
    last_check_error = p_error
  where s.report_id = p_report_id and s.user_id = p_user_id;
  return 'deferred';
end;
$$;

-- ---------------------------------------------------------------------------
-- "Connected" message claims for recipients
-- ---------------------------------------------------------------------------

-- As report_added_claims (0003), per recipient: stops repeat requests
-- queueing a recipient's "connected" message many times before ingest's
-- message_log row exists. Service role only.
create table public.report_share_added_claims (
  report_id uuid not null,
  user_id uuid not null,
  channel text not null check (channel in ('push', 'telegram')),
  queued_at timestamptz not null default now(),
  primary key (report_id, user_id, channel),
  foreign key (report_id, user_id) references public.report_shares (report_id, user_id) on delete cascade
);

alter table public.report_share_added_claims enable row level security;
revoke all on public.report_share_added_claims from anon, authenticated;
grant all on public.report_share_added_claims to service_role;

create function public.claim_share_report_added(
  p_report_id uuid,
  p_user_id uuid,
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

  if not exists (
    select 1 from public.report_shares s where s.report_id = p_report_id and s.user_id = p_user_id
  ) then
    return false;
  end if;

  insert into public.report_share_added_claims as c (report_id, user_id, channel, queued_at)
  values (p_report_id, p_user_id, p_channel, now())
  on conflict (report_id, user_id, channel) do update
  set queued_at = excluded.queued_at
  where c.queued_at <= now() - make_interval(secs => p_min_interval_seconds)
  returning c.report_id into v_claimed;

  return v_claimed is not null;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_shared_reports gains the recipient's settings
-- ---------------------------------------------------------------------------

drop function public.list_shared_reports(uuid, uuid);

create function public.list_shared_reports(p_user_id uuid, p_report_id uuid default null)
returns table (
  id uuid,
  name text,
  num_events integer,
  num_venues integer,
  is_active boolean,
  credentials_invalid_at timestamptz,
  currency_code text,
  currency_symbol text,
  owner_email text,
  shared_at timestamptz,
  push_enabled boolean,
  telegram_enabled boolean,
  daily_updates boolean,
  daily_update_time time,
  daily_update_timezone text,
  daily_update_mode text
)
language sql
stable
set search_path = ''
as $$
  select
    r.id, r.name, r.num_events, r.num_venues, r.is_active, r.credentials_invalid_at,
    r.currency_code, r.currency_symbol,
    p.email, s.created_at,
    s.push_enabled, s.telegram_enabled, s.daily_updates,
    s.daily_update_time, s.daily_update_timezone, s.daily_update_mode
  from public.report_shares s
  join public.reports r on r.id = s.report_id
  join public.profiles p on p.id = r.user_id
  where s.user_id = p_user_id
    and (p_report_id is null or s.report_id = p_report_id)
  order by s.created_at;
$$;

revoke execute on function public.report_shares_daily_state() from public, anon, authenticated;

revoke execute on function public.claim_share_daily_check(uuid, uuid) from public, anon, authenticated;
grant execute on function public.claim_share_daily_check(uuid, uuid) to service_role;

revoke execute on function public.defer_share_daily_check(uuid, uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.defer_share_daily_check(uuid, uuid, timestamptz, text) to service_role;

revoke execute on function public.claim_share_report_added(uuid, uuid, text, integer) from public, anon, authenticated;
grant execute on function public.claim_share_report_added(uuid, uuid, text, integer) to service_role;

revoke execute on function public.list_shared_reports(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_shared_reports(uuid, uuid) to service_role;
