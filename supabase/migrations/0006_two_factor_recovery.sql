-- Two-factor backup codes.
--
--  * When someone turns on two-factor sign-in (an authenticator app or a
--    passkey), the web app makes 10 one-time backup codes, shows them once
--    and stores only a SHA-256 hash of each here. The codes are random
--    (50 bits each), so a plain hash is enough; the hash input also carries
--    the user id, so equal codes on two accounts don't share a hash.
--  * A backup code can't raise a session to AAL2 (Supabase only does that
--    with the factor itself), so using one removes the account's factors
--    with the admin API and turns two-factor sign-in off. The person then
--    sets it up again.
--  * Using a code is claimed atomically (redeem_two_factor_backup_code), so
--    one code can't be spent twice by parallel requests, and attempts are
--    rate limited per account (claim_two_factor_backup_code_attempt).
--
-- Both tables are service role only: no policy, nothing granted to anon or
-- authenticated (0005 only stopped default grants to anon, so the revokes
-- below are needed). Same rules as 0001 for functions: revoked from public,
-- anon and authenticated, granted to service_role.

-- ---------------------------------------------------------------------------
-- Backup codes
-- ---------------------------------------------------------------------------

create table public.two_factor_backup_codes (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  -- Hex SHA-256 of "<user id>:<code>", code in lower case without the dash.
  code_hash text not null check (code_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now(),
  used_at timestamptz,
  unique (user_id, code_hash)
);

comment on table public.two_factor_backup_codes is
  'One-time two-factor backup codes (hashes only). Server-only.';

alter table public.two_factor_backup_codes enable row level security;
revoke all on public.two_factor_backup_codes from public, anon, authenticated;
grant all on public.two_factor_backup_codes to service_role;

-- Replaces the user's codes with a new set in one transaction, so there is
-- never a moment with both sets or neither. Returns how many were stored.
create function public.replace_two_factor_backup_codes(
  p_user_id uuid,
  p_code_hashes text[]
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
begin
  perform pg_advisory_xact_lock(hashtext('two_factor_backup_codes:' || p_user_id::text));

  delete from public.two_factor_backup_codes c
  where c.user_id = p_user_id;

  insert into public.two_factor_backup_codes (user_id, code_hash)
  select p_user_id, h
  from unnest(p_code_hashes) as h;

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

-- Marks one unused code as used and returns its id, or null when there is
-- no such unused code. One UPDATE, so two requests with the same code can't
-- both get it.
create function public.redeem_two_factor_backup_code(
  p_user_id uuid,
  p_code_hash text
)
returns bigint
language plpgsql
set search_path = ''
as $$
declare
  v_id bigint;
begin
  update public.two_factor_backup_codes c
  set used_at = now()
  where c.user_id = p_user_id
    and c.code_hash = p_code_hash
    and c.used_at is null
  returning c.id into v_id;

  return v_id;
end;
$$;

-- ---------------------------------------------------------------------------
-- Backup code rate limit
-- ---------------------------------------------------------------------------

-- One row per backup code tried. Rows older than the window are deleted by
-- the claim. Service role only.
create table public.two_factor_backup_code_attempts (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles (id) on delete cascade,
  attempted_at timestamptz not null default now()
);

create index two_factor_backup_code_attempts_user_idx
  on public.two_factor_backup_code_attempts (user_id, attempted_at);

alter table public.two_factor_backup_code_attempts enable row level security;
revoke all on public.two_factor_backup_code_attempts from public, anon, authenticated;
grant all on public.two_factor_backup_code_attempts to service_role;

-- Same shape as claim_report_add_attempt (0003): at most p_max_attempts in
-- any p_window_seconds, by the database clock. Returns 0 when claimed,
-- otherwise the seconds until the oldest attempt leaves the window. The lock
-- serialises claims for one user.
create function public.claim_two_factor_backup_code_attempt(
  p_user_id uuid,
  p_max_attempts integer default 5,
  p_window_seconds integer default 900
)
returns integer
language plpgsql
set search_path = ''
as $$
declare
  v_count integer;
  v_oldest timestamptz;
begin
  perform pg_advisory_xact_lock(hashtext('two_factor_backup_code_attempts:' || p_user_id::text));

  delete from public.two_factor_backup_code_attempts a
  where a.user_id = p_user_id
    and a.attempted_at <= now() - make_interval(secs => p_window_seconds);

  select count(*), min(a.attempted_at)
  into v_count, v_oldest
  from public.two_factor_backup_code_attempts a
  where a.user_id = p_user_id;

  if v_count >= greatest(p_max_attempts, 1) then
    return greatest(
      1,
      ceil(extract(epoch from (v_oldest + make_interval(secs => p_window_seconds) - now())))::integer
    );
  end if;

  insert into public.two_factor_backup_code_attempts (user_id) values (p_user_id);
  return 0;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.replace_two_factor_backup_codes(uuid, text[]) from public, anon, authenticated;
grant execute on function public.replace_two_factor_backup_codes(uuid, text[]) to service_role;

revoke execute on function public.redeem_two_factor_backup_code(uuid, text) from public, anon, authenticated;
grant execute on function public.redeem_two_factor_backup_code(uuid, text) to service_role;

revoke execute on function public.claim_two_factor_backup_code_attempt(uuid, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_two_factor_backup_code_attempt(uuid, integer, integer) to service_role;
