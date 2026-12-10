-- Sharing a report with other people, view only.
--
--  * The owner shares a report by email address. An account with that
--    address, once confirmed, gets the report straight away
--    (report_shares). Otherwise the address waits in
--    pending_report_shares for 30 days, and the report is added when
--    someone signs up with it and confirms it (claim_pending_report_shares).
--  * Recipients never read public.reports: its rows hold the encrypted
--    shareable link password. They see the safe columns through
--    list_shared_reports, and the web server fetches live figures for them
--    after checking report_shares.
--  * Share emails are limited per owner per day, so the form can't be used
--    to send email to any address.

create table public.report_shares (
  report_id uuid not null references public.reports (id) on delete cascade,
  user_id uuid not null references public.profiles (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (report_id, user_id)
);

create index report_shares_user_id_idx on public.report_shares (user_id);

comment on table public.report_shares is
  'Who a report is shared with (view only). Written by share_report and claim_pending_report_shares.';

create table public.pending_report_shares (
  report_id uuid not null references public.reports (id) on delete cascade,
  email text not null check (email = lower(email) and char_length(email) between 3 and 320),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now() + interval '30 days',
  primary key (report_id, email)
);

create index pending_report_shares_email_idx on public.pending_report_shares (email);

comment on table public.pending_report_shares is
  'Shares waiting for an account with this address to be confirmed. Kept 30 days.';

alter table public.profiles
  add column share_emails_window_start timestamptz,
  add column share_emails_in_window integer not null default 0 check (share_emails_in_window >= 0);

comment on column public.profiles.share_emails_window_start is
  'Start of the current one-day window for share emails. Server-only.';
comment on column public.profiles.share_emails_in_window is
  'Share emails sent in the current window. Server-only.';

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------

alter table public.report_shares enable row level security;
alter table public.pending_report_shares enable row level security;

-- The owner sees and removes everyone on their report; a recipient sees
-- and leaves their own share.
create policy report_shares_select on public.report_shares
  for select to authenticated using (
    auth.uid() = user_id
    or exists (select 1 from public.reports r where r.id = report_id and r.user_id = auth.uid())
  );
create policy report_shares_delete on public.report_shares
  for delete to authenticated using (
    auth.uid() = user_id
    or exists (select 1 from public.reports r where r.id = report_id and r.user_id = auth.uid())
  );

create policy pending_report_shares_select_owner on public.pending_report_shares
  for select to authenticated using (
    exists (select 1 from public.reports r where r.id = report_id and r.user_id = auth.uid())
  );
create policy pending_report_shares_delete_owner on public.pending_report_shares
  for delete to authenticated using (
    exists (select 1 from public.reports r where r.id = report_id and r.user_id = auth.uid())
  );

-- Adding goes through share_report only.
revoke all on public.report_shares from anon, authenticated;
grant select, delete on public.report_shares to authenticated;
grant all on public.report_shares to service_role;

revoke all on public.pending_report_shares from anon, authenticated;
grant select, delete on public.pending_report_shares to authenticated;
grant all on public.pending_report_shares to service_role;

-- ---------------------------------------------------------------------------
-- share_report
-- ---------------------------------------------------------------------------

-- Shares p_report_id (owned by p_owner_id) with p_email. Returns:
--   shared          an account with that confirmed address now has it
--   invited         no such account: waiting for one (an email goes out)
--   already_shared  that account already has it
--   already_invited already waiting (the invitation is renewed, no email)
--   self            the owner's own address
--   full            p_max_recipients people already have it or are invited
--   rate_limited    p_max_per_day share emails sent in the last day
--   not_found       no such report, or not p_owner_id's
create function public.share_report(
  p_owner_id uuid,
  p_report_id uuid,
  p_email text,
  p_max_recipients integer default 25,
  p_max_per_day integer default 20
)
returns text
language plpgsql
set search_path = ''
as $$
declare
  v_email text := lower(trim(p_email));
  v_owner_email text;
  v_recipient uuid;
  v_count integer;
  v_claimed uuid;
begin
  -- Locks the report so two shares can't both squeeze under the limit.
  perform 1 from public.reports r
  where r.id = p_report_id and r.user_id = p_owner_id
  for update;
  if not found then
    return 'not_found';
  end if;

  select lower(u.email) into v_owner_email from auth.users u where u.id = p_owner_id;
  if v_owner_email = v_email then
    return 'self';
  end if;

  delete from public.pending_report_shares
  where report_id = p_report_id and expires_at <= now();

  select u.id into v_recipient
  from auth.users u
  where lower(u.email) = v_email and u.email_confirmed_at is not null
  limit 1;

  if v_recipient = p_owner_id then
    return 'self';
  end if;

  if v_recipient is not null then
    if exists (
      select 1 from public.report_shares s
      where s.report_id = p_report_id and s.user_id = v_recipient
    ) then
      return 'already_shared';
    end if;
  elsif exists (
    select 1 from public.pending_report_shares p
    where p.report_id = p_report_id and p.email = v_email
  ) then
    update public.pending_report_shares
    set expires_at = now() + interval '30 days'
    where report_id = p_report_id and email = v_email;
    return 'already_invited';
  end if;

  select
    (select count(*) from public.report_shares s where s.report_id = p_report_id)
    + (select count(*) from public.pending_report_shares p where p.report_id = p_report_id)
  into v_count;
  if v_count >= p_max_recipients then
    return 'full';
  end if;

  -- One share email each: claim a slot in the owner's daily window.
  update public.profiles
  set
    share_emails_window_start = case
      when share_emails_window_start is null or share_emails_window_start <= now() - interval '1 day'
        then now() else share_emails_window_start end,
    share_emails_in_window = case
      when share_emails_window_start is null or share_emails_window_start <= now() - interval '1 day'
        then 1 else share_emails_in_window + 1 end
  where id = p_owner_id
    and (
      share_emails_window_start is null
      or share_emails_window_start <= now() - interval '1 day'
      or share_emails_in_window < p_max_per_day
    )
  returning id into v_claimed;
  if v_claimed is null then
    return 'rate_limited';
  end if;

  if v_recipient is not null then
    insert into public.report_shares (report_id, user_id) values (p_report_id, v_recipient);
    return 'shared';
  end if;

  insert into public.pending_report_shares (report_id, email) values (p_report_id, v_email);
  return 'invited';
end;
$$;

-- ---------------------------------------------------------------------------
-- claim_pending_report_shares
-- ---------------------------------------------------------------------------

-- Moves shares waiting for p_user_id's address onto the account, once that
-- address is confirmed. Returns how many were added.
create function public.claim_pending_report_shares(p_user_id uuid)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_email text;
  v_added integer;
begin
  select lower(u.email) into v_email
  from auth.users u
  where u.id = p_user_id and u.email_confirmed_at is not null;
  if v_email is null then
    return 0;
  end if;

  if not exists (select 1 from public.pending_report_shares p where p.email = v_email) then
    return 0;
  end if;

  insert into public.report_shares (report_id, user_id)
  select p.report_id, p_user_id
  from public.pending_report_shares p
  join public.reports r on r.id = p.report_id
  where p.email = v_email
    and p.expires_at > now()
    and r.user_id <> p_user_id
  on conflict do nothing;
  get diagnostics v_added = row_count;

  delete from public.pending_report_shares where email = v_email;
  return v_added;
end;
$$;

-- ---------------------------------------------------------------------------
-- list_shared_reports, list_report_recipients
-- ---------------------------------------------------------------------------

-- Reports shared with p_user_id (or just p_report_id), with only the
-- columns a recipient may see: never the link or credentials.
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
  daily_update_timezone text,
  owner_email text,
  shared_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select
    r.id, r.name, r.num_events, r.num_venues, r.is_active, r.credentials_invalid_at,
    r.currency_code, r.currency_symbol, r.daily_update_timezone,
    p.email, s.created_at
  from public.report_shares s
  join public.reports r on r.id = s.report_id
  join public.profiles p on p.id = r.user_id
  where s.user_id = p_user_id
    and (p_report_id is null or s.report_id = p_report_id)
  order by s.created_at;
$$;

-- Everyone p_report_id is shared with or waiting for, if p_owner_id owns it.
create function public.list_report_recipients(p_owner_id uuid, p_report_id uuid)
returns table (
  email text,
  user_id uuid,
  pending boolean,
  created_at timestamptz
)
language sql
stable
set search_path = ''
as $$
  select p.email, s.user_id, false, s.created_at
  from public.report_shares s
  join public.reports r on r.id = s.report_id
  join public.profiles p on p.id = s.user_id
  where s.report_id = p_report_id and r.user_id = p_owner_id
  union all
  select ps.email, null::uuid, true, ps.created_at
  from public.pending_report_shares ps
  join public.reports r on r.id = ps.report_id
  where ps.report_id = p_report_id and r.user_id = p_owner_id and ps.expires_at > now()
  order by 4;
$$;

revoke execute on function public.share_report(uuid, uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.share_report(uuid, uuid, text, integer, integer) to service_role;

revoke execute on function public.claim_pending_report_shares(uuid) from public, anon, authenticated;
grant execute on function public.claim_pending_report_shares(uuid) to service_role;

revoke execute on function public.list_shared_reports(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_shared_reports(uuid, uuid) to service_role;

revoke execute on function public.list_report_recipients(uuid, uuid) from public, anon, authenticated;
grant execute on function public.list_report_recipients(uuid, uuid) to service_role;
