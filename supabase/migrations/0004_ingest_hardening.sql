-- Ingest hardening: back off daily sends that keep failing.
--
-- Before this, a daily send that failed with a temporary error gave the day
-- back (daily_claimed_at = null) without stamping last_daily_check_at, so
-- the 15-minute cron re-enqueued it all day, each time with the queue's own
-- retries on top. Now the Worker calls defer_daily_check instead: it counts
-- the attempt and sets the earliest time the next one may start. After
-- four attempts in a row the day is finished with the error recorded.
--
--   attempt 1 fails -> next try in 10 minutes
--   attempt 2 fails -> next try in 1 hour
--   attempt 3 fails -> next try in 3 hours
--   attempt 4 fails -> the day is done; tomorrow starts again from 0
--
-- Same rules as 0001: every new function is revoked from public, anon and
-- authenticated, and granted to service_role where the server calls it.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

alter table public.reports
  add column daily_attempts integer not null default 0
    check (daily_attempts >= 0),
  add column daily_next_attempt_at timestamptz;

comment on column public.reports.daily_attempts is
  'Failed daily-send attempts since the last finished day. Reset when a day finishes. Server-only.';
comment on column public.reports.daily_next_attempt_at is
  'After a failed daily send, the earliest the next attempt may start. Server-only.';

-- ---------------------------------------------------------------------------
-- The daily-send view
-- ---------------------------------------------------------------------------

-- r.* was expanded when the view was created, so it has to be rebuilt to
-- pick up the new columns. Same definition as 0001.
drop view public.reports_due_daily;

create view public.reports_due_daily
with (security_invoker = true)
as
select
  r.*,
  p.telegram_chat_id,
  p.telegram_linked_at,
  p.notify_show_sold,
  p.notify_show_gross,
  exists (
    select 1 from public.push_subscriptions ps where ps.user_id = r.user_id
  ) as has_push_device
from public.reports r
join public.profiles p on p.id = r.user_id
where r.is_active = true
  and r.daily_updates = true
  and r.credentials_invalid_at is null
  and (
    r.push_enabled = true
    or (
      r.telegram_enabled = true
      and p.telegram_chat_id is not null
      and p.telegram_linked_at is not null
    )
  );

-- ---------------------------------------------------------------------------
-- Functions and triggers
-- ---------------------------------------------------------------------------

-- Keeps the backoff columns server-only, and resets them when they no
-- longer apply: when a day finishes, when the link or username changes, or
-- when daily updates are paused or switched back on.
create function public.reports_daily_backoff()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if auth.uid() is not null then
    if tg_op = 'INSERT' then
      new.daily_attempts := 0;
      new.daily_next_attempt_at := null;
    elsif new.daily_attempts is distinct from old.daily_attempts
       or new.daily_next_attempt_at is distinct from old.daily_next_attempt_at
    then
      raise exception 'Cannot modify protected report fields';
    end if;
  end if;

  if tg_op = 'UPDATE' and (
    (new.daily_completed_at is not null
      and new.daily_completed_at is distinct from old.daily_completed_at)
    or new.shareable_link is distinct from old.shareable_link
    or new.red61_username is distinct from old.red61_username
    or new.is_active is distinct from old.is_active
    or new.daily_updates is distinct from old.daily_updates
  ) then
    new.daily_attempts := 0;
    new.daily_next_attempt_at := null;
  end if;

  return new;
end;
$$;

create trigger reports_daily_backoff
  before insert or update on public.reports
  for each row
  execute function public.reports_daily_backoff();

-- As in 0001, plus: no claim while a failed send is backing off, and an
-- attempt count left over from an earlier episode (more than 12 hours since
-- the last scheduled retry, longer than any backoff step) starts again at 0.
create or replace function public.claim_daily_check(p_report_id uuid)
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
    coalesce(nullif(r.daily_update_timezone, ''), 'UTC'),
    r.daily_update_time - time '00:00'
  into v_tz, v_offset
  from public.reports r
  where r.id = p_report_id;

  if not found then
    return null;
  end if;

  begin
    v_today := ((now() at time zone v_tz) - v_offset)::date;
  exception when others then
    -- Unknown zone name: fall back to UTC rather than never sending.
    v_tz := 'UTC';
    v_today := ((now() at time zone 'UTC') - v_offset)::date;
  end;

  update public.reports r
  set
    daily_claimed_at = now(),
    daily_attempts = case
      when r.daily_next_attempt_at < now() - interval '12 hours' then 0
      else r.daily_attempts
    end,
    daily_next_attempt_at = case
      when r.daily_next_attempt_at < now() - interval '12 hours' then null
      else r.daily_next_attempt_at
    end
  where r.id = p_report_id
    and (
      r.daily_completed_at is null
      or ((r.daily_completed_at at time zone v_tz) - v_offset)::date < v_today
    )
    and (
      r.daily_claimed_at is null
      or r.daily_claimed_at <= now() - interval '30 minutes'
      -- The last claim already finished (an earlier day's send).
      or (r.daily_completed_at is not null and r.daily_completed_at >= r.daily_claimed_at)
    )
    and (
      r.daily_next_attempt_at is null
      or r.daily_next_attempt_at <= now()
    )
  returning r.daily_claimed_at into v_claim;

  return v_claim;
end;
$$;

-- A daily send held by p_claim failed in a way that may clear up. Counts
-- the attempt, records p_error, and either gives the day back with a time
-- before which it can't be claimed again ('deferred'), or, on the fourth
-- failure, finishes the day ('exhausted'). Returns null when p_claim no
-- longer holds the day.
create function public.defer_daily_check(
  p_report_id uuid,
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
  select r.daily_attempts + 1
  into v_attempts
  from public.reports r
  where r.id = p_report_id
    and r.daily_claimed_at = p_claim
  for update;

  if not found then
    return null;
  end if;

  if v_attempts >= 4 then
    -- daily_completed_at changing resets the backoff (reports_daily_backoff).
    update public.reports r
    set
      daily_completed_at = now(),
      last_daily_check_at = now(),
      last_check_error = p_error
    where r.id = p_report_id;
    return 'exhausted';
  end if;

  update public.reports r
  set
    daily_claimed_at = null,
    daily_attempts = v_attempts,
    daily_next_attempt_at = now() + case v_attempts
      when 1 then interval '10 minutes'
      when 2 then interval '1 hour'
      else interval '3 hours'
    end,
    last_check_error = p_error
  where r.id = p_report_id;
  return 'deferred';
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

-- The view was rebuilt, so its grants were dropped with it.
revoke all on public.reports_due_daily from anon, authenticated;
grant all on public.reports_due_daily to service_role;

revoke execute on function public.reports_daily_backoff() from public, anon, authenticated;

revoke execute on function public.claim_daily_check(uuid) from public, anon, authenticated;
grant execute on function public.claim_daily_check(uuid) to service_role;

revoke execute on function public.defer_daily_check(uuid, timestamptz, text) from public, anon, authenticated;
grant execute on function public.defer_daily_check(uuid, timestamptz, text) to service_role;
