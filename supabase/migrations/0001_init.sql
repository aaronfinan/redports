-- Redports database schema.
--
-- One file, top to bottom: types, tables, indexes, the daily-send view,
-- functions and triggers, row level security, then grants.
--
-- A few ground rules the rest of the file follows:
--  * Sales figures are never stored. Reports hold the Red61 link and an
--    encrypted password; figures are fetched live and kept on the user's own
--    device. "Only when sales change" reports keep a keyed fingerprint (an
--    HMAC), never the numbers.
--  * Browsers talk to the database with the user's own token, so every table
--    has row level security on. Anything the server alone may write is
--    either not granted to anon/authenticated or guarded by a trigger.
--  * Postgres grants EXECUTE on new functions to PUBLIC. Every function here
--    is revoked from public, anon and authenticated, and granted to
--    service_role where the server calls it. Keep doing that in new
--    migrations.

create extension if not exists "pgcrypto";

-- ---------------------------------------------------------------------------
-- Types
-- ---------------------------------------------------------------------------

create type public.broadcast_status as enum (
  'draft',
  'queued',
  'sending',
  'completed',
  'failed',
  'cancelled'
);

create type public.broadcast_delivery_status as enum (
  'queued',
  'sent',
  'failed',
  'skipped'
);

-- ---------------------------------------------------------------------------
-- Accounts
-- ---------------------------------------------------------------------------

-- One row per auth.users row, created by the handle_new_user trigger.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  email text not null,
  created_at timestamptz not null default now(),
  telegram_chat_id bigint unique,
  telegram_user_id bigint unique,
  telegram_username text,
  telegram_linked_at timestamptz,
  is_admin boolean not null default false,
  stripe_customer_id text unique,
  reports_added_count integer not null default 0 check (reports_added_count >= 0),
  first_report_added_at timestamptz,
  tip_prompts_shown integer not null default 0 check (tip_prompts_shown between 0 and 7),
  last_tip_prompt_at timestamptz,
  last_tip_checkout_at timestamptz,
  tip_checkouts_in_window integer not null default 0 check (tip_checkouts_in_window >= 0),
  notify_show_sold boolean not null default true,
  notify_show_gross boolean not null default true,
  last_push_test_at timestamptz
);

comment on column public.profiles.tip_prompts_shown is
  'Bitmask of automatic tip prompts already shown: 1 first report, 2 third report, 4 day 30. Server-only.';
comment on column public.profiles.last_tip_checkout_at is
  'Start of the current one-hour tip checkout rate-limit window. Server-only.';
comment on column public.profiles.notify_show_sold is
  'Show the sold count in push and Telegram text (lock screens).';
comment on column public.profiles.notify_show_gross is
  'Show the gross amount in push and Telegram text (lock screens).';
comment on column public.profiles.last_push_test_at is
  'Rate limit for "Send test". Server-only.';

-- An admin can raise or lower one account's report limit.
create table public.account_overrides (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  reason text not null check (char_length(trim(reason)) >= 1),
  applied_by uuid references public.profiles (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  max_reports integer not null check (max_reports between 1 and 1000)
);

comment on table public.account_overrides is
  'Per-account fair-use report limit set by an admin. Absent row = the default of 10.';

-- ---------------------------------------------------------------------------
-- Reports
-- ---------------------------------------------------------------------------

-- Red61 hostnames that need an explicit currency. Everything else is
-- worked out from the hostname (see packages/core).
create table public.instances (
  hostname text primary key,
  currency_code text not null default 'USD',
  currency_symbol text not null default '$'
);

create table public.reports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 20),
  shareable_link text not null,
  red61_username text not null,
  red61_password_encrypted text not null,
  daily_updates boolean not null default true,
  num_events integer not null default 0,
  num_venues integer not null default 0,
  currency_code text not null default 'USD',
  currency_symbol text not null default '$',
  last_checked_at timestamptz,
  last_check_error text,
  created_at timestamptz not null default now(),
  daily_update_time time not null default '06:00',
  daily_update_timezone text not null default 'UTC'
    check (char_length(daily_update_timezone) between 1 and 64),
  last_daily_check_at timestamptz,
  is_active boolean not null default true,
  credentials_invalid_at timestamptz,
  push_enabled boolean not null default false,
  telegram_enabled boolean not null default false,
  daily_update_mode text not null default 'every_day'
    check (daily_update_mode in ('every_day', 'on_change')),
  last_sent_fingerprint text check (char_length(last_sent_fingerprint) <= 80),
  daily_claimed_at timestamptz,
  daily_completed_at timestamptz,
  constraint reports_daily_update_time_slot
    check (extract(epoch from daily_update_time) % 900 = 0)
);

comment on column public.reports.credentials_invalid_at is
  'When Red61 last rejected the stored password (401/403). While set, nothing fetches the report. Server-only.';
comment on column public.reports.push_enabled is
  'Daily update goes to the owner''s push devices.';
comment on column public.reports.telegram_enabled is
  'Daily update goes to Telegram; the report also appears in the bot.';
comment on column public.reports.daily_update_mode is
  'every_day: always send (nothing stored). on_change: send only when the figures changed (keeps a keyed fingerprint).';
comment on column public.reports.last_sent_fingerprint is
  'v1: + HMAC of the figures last sent, for on_change reports. No figures. Server-only.';
comment on column public.reports.daily_claimed_at is
  'When a daily send last claimed the day. Server-only.';
comment on column public.reports.daily_completed_at is
  'When the last daily send finished (sent, skipped or permanent error). Server-only.';
comment on constraint reports_daily_update_time_slot on public.reports is
  'Daily updates are sent on a 15-minute cron, so the time must be on :00, :15, :30 or :45.';

create index reports_user_id_idx on public.reports (user_id);
create index reports_user_active_idx on public.reports (user_id, is_active);
create index reports_daily_updates_idx on public.reports (daily_updates) where daily_updates = true;

-- ---------------------------------------------------------------------------
-- Telegram
-- ---------------------------------------------------------------------------

-- One-time tokens behind the "Connect Telegram" deep link. Only the hash
-- is stored.
create table public.telegram_link_tokens (
  user_id uuid primary key references public.profiles (id) on delete cascade,
  token_hash text not null unique,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- Where each chat is in a multi-step bot conversation.
create table public.tg_conversation_state (
  chat_id bigint primary key,
  user_id uuid references public.profiles (id) on delete cascade,
  state text,
  context jsonb not null default '{}',
  updated_at timestamptz not null default now()
);

-- Inbound and outbound bot traffic. Summaries only, never figures.
create table public.message_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  report_id uuid references public.reports (id) on delete set null,
  direction text not null check (direction in ('inbound', 'outbound', 'system')),
  channel text not null default 'telegram',
  summary text not null,
  metadata jsonb not null default '{}',
  created_at timestamptz not null default now()
);

create index message_log_user_id_idx on public.message_log (user_id);
create index message_log_created_at_idx on public.message_log (created_at desc);

-- Telegram retries webhooks; this stops the same update being handled twice.
create unique index message_log_telegram_update_id_unique
  on public.message_log ((metadata ->> 'telegram_update_id'))
  where metadata ? 'telegram_update_id';

-- ---------------------------------------------------------------------------
-- Push notifications
-- ---------------------------------------------------------------------------

create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles (id) on delete cascade,
  endpoint text not null unique
    check (char_length(endpoint) <= 1024 and endpoint like 'https://%'),
  p256dh text not null check (char_length(p256dh) between 80 and 100),
  auth text not null check (char_length(auth) between 16 and 32),
  session_id uuid,
  vapid_key_id text not null check (char_length(vapid_key_id) between 1 and 64),
  device_label text check (char_length(device_label) <= 80),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  last_success_at timestamptz,
  failure_count integer not null default 0 check (failure_count >= 0)
);

comment on table public.push_subscriptions is
  'Web Push subscriptions, one per device. Written only by the server (service role).';

create index push_subscriptions_user_id_idx on public.push_subscriptions (user_id, updated_at desc);

-- ---------------------------------------------------------------------------
-- Broadcasts (admin messages to every user)
-- ---------------------------------------------------------------------------

create table public.broadcasts (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) >= 1),
  message text not null check (char_length(trim(message)) >= 1),
  status public.broadcast_status not null default 'draft',
  created_by uuid not null references public.profiles (id) on delete restrict,
  created_at timestamptz not null default now(),
  started_at timestamptz,
  completed_at timestamptz,
  total_recipients integer not null default 0 check (total_recipients >= 0),
  sent_count integer not null default 0 check (sent_count >= 0),
  failed_count integer not null default 0 check (failed_count >= 0),
  skipped_count integer not null default 0 check (skipped_count >= 0)
);

create index broadcasts_created_at_idx on public.broadcasts (created_at desc);

create table public.broadcast_deliveries (
  id uuid primary key default gen_random_uuid(),
  broadcast_id uuid not null references public.broadcasts (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  channel text not null check (channel in ('telegram', 'push')),
  status public.broadcast_delivery_status not null default 'queued',
  provider_message_id text,
  error text,
  attempts integer not null default 0 check (attempts >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (broadcast_id, user_id)
);

create index broadcast_deliveries_broadcast_status_idx
  on public.broadcast_deliveries (broadcast_id, status);

-- ---------------------------------------------------------------------------
-- Tips (Stripe)
-- ---------------------------------------------------------------------------

-- Amounts are in the currency's minor unit (pence, cents).
create table public.tips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  kind text not null check (kind in ('one_off', 'monthly')),
  amount integer not null check (amount > 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  stripe_checkout_session_id text unique,
  stripe_payment_intent_id text unique,
  stripe_invoice_id text unique,
  stripe_subscription_id text,
  paid_at timestamptz not null,
  created_at timestamptz not null default now(),
  constraint tips_stripe_reference_check check (
    (kind = 'one_off' and stripe_checkout_session_id is not null)
    or (kind = 'monthly' and stripe_invoice_id is not null)
  )
);

create index tips_user_id_idx on public.tips (user_id, paid_at desc);
create index tips_paid_at_idx on public.tips (paid_at desc);

create table public.monthly_tips (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.profiles (id) on delete set null,
  stripe_subscription_id text not null unique,
  stripe_customer_id text,
  amount integer not null check (amount > 0),
  currency text not null check (currency ~ '^[a-z]{3}$'),
  status text not null,
  cancel_at_period_end boolean not null default false,
  current_period_end timestamptz,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index monthly_tips_user_id_idx on public.monthly_tips (user_id);
create index monthly_tips_status_idx on public.monthly_tips (status);

-- Stripe event IDs already handled, so a retried webhook is a no-op.
create table public.stripe_events (
  id text primary key,
  type text not null,
  processed_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- The daily-send view
-- ---------------------------------------------------------------------------

-- What the ingest Worker reads every 15 minutes: reports that are switched
-- on, haven't had their password rejected, and have somewhere to go (push,
-- or a linked Telegram chat). Service role only.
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

-- New sign-up: create the profile.
create function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.profiles (id, email)
  values (new.id, new.email);
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row
  execute function public.handle_new_user();

-- A password change or recovery removes every push subscription on the
-- account, so a lost device stops getting figures straight away. Devices
-- still in use re-subscribe on their next visit.
create function public.handle_auth_password_change()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.encrypted_password is distinct from old.encrypted_password then
    delete from public.push_subscriptions where user_id = new.id;
  end if;
  return new;
end;
$$;

-- Some Supabase setups refuse triggers on auth.users. If so, carry on: the
-- web app's reset path deletes the subscriptions too, and sends check the
-- sign-in session is still alive.
do $$
begin
  create trigger on_auth_user_password_changed
    after update of encrypted_password on auth.users
    for each row
    execute function public.handle_auth_password_change();
exception
  when insufficient_privilege then
    raise notice 'Could not create the password-change trigger on auth.users; the web app deletes push subscriptions on password reset instead.';
end;
$$;

-- Guards every write to reports. Users can rename, pause, pick channels and
-- set the schedule. Everything else (the link, credentials, server
-- bookkeeping) is server-only. Also enforces the fair-use cap of 10 reports
-- per account unless account_overrides says otherwise.
create function public.enforce_report_user_writes()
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

  -- Service-role and other server-side writes bypass enforcement.
  if auth.uid() is null then
    return new;
  end if;

  if auth.uid() <> new.user_id then
    raise exception 'Cannot modify another user''s report';
  end if;

  if tg_op = 'INSERT' then
    -- Server-only columns: only the service role may set them.
    new.last_checked_at := null;
    new.last_daily_check_at := null;
    new.last_check_error := null;
    new.credentials_invalid_at := null;
    new.last_sent_fingerprint := null;
    new.daily_claimed_at := null;
    new.daily_completed_at := null;

    -- Fair-use cap. The lock serialises concurrent inserts for one user so
    -- two at once can't both pass the count. Paused reports count too.
    perform pg_advisory_xact_lock(hashtext(new.user_id::text));

    select coalesce(
      (select o.max_reports from public.account_overrides o where o.user_id = new.user_id),
      10
    ) into v_limit;

    select count(*) into v_count from public.reports r where r.user_id = new.user_id;

    if v_count >= v_limit then
      raise exception 'Report limit reached' using errcode = 'P0001', hint = 'report_limit';
    end if;

    return new;
  end if;

  if tg_op = 'UPDATE' then
    if new.shareable_link is distinct from old.shareable_link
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

create trigger enforce_report_user_writes
  before insert or update on public.reports
  for each row
  execute function public.enforce_report_user_writes();

-- Counts reports added over the account's lifetime (for the tip prompts).
-- Returns the new count.
create function public.record_report_added(p_user_id uuid)
returns integer
language sql
set search_path = ''
as $$
  update public.profiles
  set
    reports_added_count = reports_added_count + 1,
    first_report_added_at = coalesce(first_report_added_at, now())
  where id = p_user_id
  returning reports_added_count;
$$;

-- Live-fetch rate limit, one fetch per report every p_min_interval_seconds,
-- claimed with the database clock. Returns 0 when claimed, otherwise the
-- seconds to wait (null if the report doesn't exist).
create function public.claim_live_fetch(
  p_report_id uuid,
  p_min_interval_seconds integer default 20
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_claimed uuid;
  v_last timestamptz;
begin
  update public.reports
  set last_checked_at = now()
  where id = p_report_id
    and (
      last_checked_at is null
      or last_checked_at <= now() - make_interval(secs => p_min_interval_seconds)
    )
  returning id into v_claimed;

  if v_claimed is not null then
    return 0;
  end if;

  select r.last_checked_at into v_last from public.reports r where r.id = p_report_id;
  if not found then
    return null;
  end if;

  return greatest(
    1,
    ceil(extract(epoch from (v_last + make_interval(secs => p_min_interval_seconds) - now())))::integer
  );
end;
$$;

-- Claims today's daily send for a report, in the report's own time zone, so
-- two cron runs can't both send it. Returns the claim time, or null if it's
-- already been sent today or another run holds a fresh claim. A claim older
-- than 30 minutes is treated as abandoned.
create function public.claim_daily_check(p_report_id uuid)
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
  set daily_claimed_at = now()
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
  returning r.daily_claimed_at into v_claim;

  return v_claim;
end;
$$;

-- Saves a device's push subscription and keeps at most p_max_devices per
-- user (the oldest go first), in one transaction.
create function public.save_push_subscription(
  p_user_id uuid,
  p_endpoint text,
  p_p256dh text,
  p_auth text,
  p_session_id uuid,
  p_vapid_key_id text,
  p_device_label text,
  p_max_devices integer default 10
)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_id uuid;
begin
  -- Serialise saves for one user so two at once can't both skip the cap.
  perform pg_advisory_xact_lock(hashtext('push_subscriptions:' || p_user_id::text));

  insert into public.push_subscriptions as ps (
    user_id, endpoint, p256dh, auth, session_id, vapid_key_id, device_label
  )
  values (
    p_user_id, p_endpoint, p_p256dh, p_auth, p_session_id, p_vapid_key_id, left(p_device_label, 80)
  )
  on conflict (endpoint) do update
  set
    user_id = excluded.user_id,
    p256dh = excluded.p256dh,
    auth = excluded.auth,
    session_id = excluded.session_id,
    vapid_key_id = excluded.vapid_key_id,
    device_label = excluded.device_label,
    failure_count = 0,
    updated_at = now(),
    -- A device changing hands starts fresh for its new owner.
    created_at = case when ps.user_id = excluded.user_id then ps.created_at else now() end,
    last_success_at = case when ps.user_id = excluded.user_id then ps.last_success_at else null end
  returning ps.id into v_id;

  delete from public.push_subscriptions d
  where d.user_id = p_user_id
    and d.id <> v_id
    and d.id in (
      select s.id
      from public.push_subscriptions s
      where s.user_id = p_user_id
      order by s.updated_at desc, s.id
      offset greatest(p_max_devices, 1)
    );

  return v_id;
end;
$$;

-- Drops subscriptions whose sign-in session has gone (signed out, expired
-- or revoked after a password reset). A null p_user_id sweeps everyone.
-- Security definer because only the owner can read auth.sessions.
create function public.prune_push_subscriptions(p_user_id uuid default null)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_count integer;
begin
  delete from public.push_subscriptions ps
  where (p_user_id is null or ps.user_id = p_user_id)
    and (
      ps.session_id is null
      or not exists (
        select 1
        from auth.sessions s
        where s.id = ps.session_id
          and s.user_id = ps.user_id
          and (s.not_after is null or s.not_after > now())
      )
    );

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- "Send test" rate limit, same shape as claim_live_fetch.
create function public.claim_push_test(
  p_user_id uuid,
  p_min_interval_seconds integer default 60
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_claimed uuid;
  v_last timestamptz;
begin
  update public.profiles
  set last_push_test_at = now()
  where id = p_user_id
    and (
      last_push_test_at is null
      or last_push_test_at <= now() - make_interval(secs => p_min_interval_seconds)
    )
  returning id into v_claimed;

  if v_claimed is not null then
    return 0;
  end if;

  select p.last_push_test_at into v_last from public.profiles p where p.id = p_user_id;
  if not found then
    return null;
  end if;

  return greatest(
    1,
    ceil(extract(epoch from (v_last + make_interval(secs => p_min_interval_seconds) - now())))::integer
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.profiles enable row level security;
alter table public.account_overrides enable row level security;
alter table public.instances enable row level security;
alter table public.reports enable row level security;
alter table public.telegram_link_tokens enable row level security;
alter table public.tg_conversation_state enable row level security;
alter table public.message_log enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.broadcasts enable row level security;
alter table public.broadcast_deliveries enable row level security;
alter table public.tips enable row level security;
alter table public.monthly_tips enable row level security;
alter table public.stripe_events enable row level security;

-- tg_conversation_state, broadcasts, broadcast_deliveries and stripe_events
-- have no policies: only the service role touches them.

create policy profiles_select_own on public.profiles
  for select using (auth.uid() = id);
create policy profiles_update_own on public.profiles
  for update using (auth.uid() = id);

create policy account_overrides_select_own on public.account_overrides
  for select using (auth.uid() = user_id);

create policy instances_select_all on public.instances
  for select using (true);

create policy reports_select_own on public.reports
  for select using (auth.uid() = user_id);
create policy reports_insert_own on public.reports
  for insert with check (auth.uid() = user_id);
create policy reports_update_own on public.reports
  for update using (auth.uid() = user_id);
create policy reports_delete_own on public.reports
  for delete using (auth.uid() = user_id);

create policy telegram_link_tokens_select_own on public.telegram_link_tokens
  for select using (auth.uid() = user_id);
create policy telegram_link_tokens_insert_own on public.telegram_link_tokens
  for insert with check (auth.uid() = user_id);
create policy telegram_link_tokens_update_own on public.telegram_link_tokens
  for update using (auth.uid() = user_id);
create policy telegram_link_tokens_delete_own on public.telegram_link_tokens
  for delete using (auth.uid() = user_id);

create policy message_log_select_own on public.message_log
  for select using (auth.uid() = user_id);

create policy push_subscriptions_select_own on public.push_subscriptions
  for select to authenticated using (auth.uid() = user_id);
create policy push_subscriptions_delete_own on public.push_subscriptions
  for delete to authenticated using (auth.uid() = user_id);

create policy tips_select_own on public.tips
  for select using (auth.uid() = user_id);

create policy monthly_tips_select_own on public.monthly_tips
  for select using (auth.uid() = user_id);

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

-- Profiles: users may only change their notification preferences.
revoke update on public.profiles from authenticated;
grant update (notify_show_sold, notify_show_gross) on public.profiles to authenticated;

-- Push subscriptions: the browser never needs the keys or endpoint back,
-- and every write goes through the server so endpoints get checked first.
revoke all on public.push_subscriptions from anon, authenticated;
grant select (id, device_label, created_at, last_success_at) on public.push_subscriptions to authenticated;
grant delete on public.push_subscriptions to authenticated;
grant all on public.push_subscriptions to service_role;

-- Tips are written by the Stripe webhook only.
revoke insert, update, delete, truncate on public.tips from anon, authenticated;
revoke insert, update, delete, truncate on public.monthly_tips from anon, authenticated;
revoke all on public.stripe_events from anon, authenticated;

-- The daily-send view holds encrypted credentials: server only.
revoke all on public.reports_due_daily from anon, authenticated;
grant all on public.reports_due_daily to service_role;

-- Functions: server only.
revoke execute on function public.handle_new_user() from public, anon, authenticated;
revoke execute on function public.handle_auth_password_change() from public, anon, authenticated;
revoke execute on function public.enforce_report_user_writes() from public, anon, authenticated;

revoke execute on function public.record_report_added(uuid) from public, anon, authenticated;
grant execute on function public.record_report_added(uuid) to service_role;

revoke execute on function public.claim_live_fetch(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_live_fetch(uuid, integer) to service_role;

revoke execute on function public.claim_daily_check(uuid) from public, anon, authenticated;
grant execute on function public.claim_daily_check(uuid) to service_role;

revoke execute on function public.save_push_subscription(uuid, text, text, text, uuid, text, text, integer)
  from public, anon, authenticated;
grant execute on function public.save_push_subscription(uuid, text, text, text, uuid, text, text, integer)
  to service_role;

revoke execute on function public.prune_push_subscriptions(uuid) from public, anon, authenticated;
grant execute on function public.prune_push_subscriptions(uuid) to service_role;

revoke execute on function public.claim_push_test(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_push_test(uuid, integer) to service_role;
