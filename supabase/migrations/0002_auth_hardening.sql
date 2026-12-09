-- Auth hardening.
--
--  * A throttle for Account → "Send password reset email" (one per user per
--    10 minutes), claimed atomically like claim_push_test.
--  * Two-factor sign-in at the database too: once an account has a verified
--    authenticator app, its rows are only reachable with an AAL2 token. The
--    web app already asks for the code before any signed-in page or API
--    route; this stops a password-only (AAL1) token from reading or changing
--    the same rows by talking to the Data API directly.
--
-- Same rules as 0001: every function is revoked from public, anon and
-- authenticated, and granted only to the roles that call it.

-- ---------------------------------------------------------------------------
-- Password reset email throttle
-- ---------------------------------------------------------------------------

alter table public.profiles
  add column last_password_reset_email_at timestamptz;

comment on column public.profiles.last_password_reset_email_at is
  'Rate limit for Account → "Send password reset email". Server-only.';

-- Returns true when the caller may send now (and records the send), false
-- when one went out less than p_interval_seconds ago or the profile doesn't
-- exist. One UPDATE, so parallel requests can't both claim.
create function public.claim_password_reset_email(
  p_user_id uuid,
  p_interval_seconds integer default 600
)
returns boolean
language plpgsql
set search_path = ''
as $$
declare
  v_claimed uuid;
begin
  update public.profiles
  set last_password_reset_email_at = now()
  where id = p_user_id
    and (
      last_password_reset_email_at is null
      or last_password_reset_email_at <= now() - make_interval(secs => p_interval_seconds)
    )
  returning id into v_claimed;

  return v_claimed is not null;
end;
$$;

revoke execute on function public.claim_password_reset_email(uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_password_reset_email(uuid, integer) to service_role;

-- ---------------------------------------------------------------------------
-- Two-factor sign-in (AAL2) for accounts that have it
-- ---------------------------------------------------------------------------

-- True when the current token is AAL2, or the user has no verified factor.
-- Security definer so it can read auth.mfa_factors; it only ever looks at
-- the caller's own factors. Policies call it as (select ...) so it runs once
-- per statement, not once per row.
create function public.session_meets_mfa()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(auth.jwt() ->> 'aal', '') = 'aal2'
    or not exists (
      select 1
      from auth.mfa_factors f
      where f.user_id = auth.uid()
        and f.status = 'verified'
    );
$$;

-- Unlike the server-only functions, row level security evaluates this as
-- the signed-in user, so authenticated needs EXECUTE. It returns one
-- boolean about the caller and nothing else.
revoke execute on function public.session_meets_mfa() from public, anon, authenticated;
grant execute on function public.session_meets_mfa() to authenticated, service_role;

-- Restrictive policies are ANDed with the existing per-user policies.
-- The service role bypasses row level security, so server jobs, webhooks
-- and the bot are unaffected. instances is public reference data: left out.
create policy profiles_require_mfa on public.profiles
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy account_overrides_require_mfa on public.account_overrides
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy reports_require_mfa on public.reports
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy telegram_link_tokens_require_mfa on public.telegram_link_tokens
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy message_log_require_mfa on public.message_log
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy push_subscriptions_require_mfa on public.push_subscriptions
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy tips_require_mfa on public.tips
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));

create policy monthly_tips_require_mfa on public.monthly_tips
  as restrictive for all to authenticated
  using ((select public.session_meets_mfa()))
  with check ((select public.session_meets_mfa()));
