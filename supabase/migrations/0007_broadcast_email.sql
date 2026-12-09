-- Broadcasts by email.
--
--  * A broadcast goes either to app notifications and Telegram (as before)
--    or by email to every account's sign-in address.
--  * An email broadcast is either feature news or a service notice.
--    Feature news can be turned off, from the account page or from the
--    link at the bottom of each one (it carries a random per-account
--    token, so it works without signing in). Service notices (outages,
--    maintenance, changes to the service) go to everyone and have no
--    unsubscribe link.

alter table public.broadcasts
  add column channel text not null default 'app' check (channel in ('app', 'email')),
  add column email_kind text check (email_kind in ('feature', 'service')),
  add constraint broadcasts_email_kind_check_channel
    check ((channel = 'email') = (email_kind is not null));

alter table public.broadcast_deliveries
  drop constraint broadcast_deliveries_channel_check;
alter table public.broadcast_deliveries
  add constraint broadcast_deliveries_channel_check check (channel in ('telegram', 'push', 'email'));

alter table public.profiles
  add column broadcast_emails boolean not null default true,
  add column email_unsubscribe_token uuid not null default gen_random_uuid() unique;

comment on column public.profiles.broadcast_emails is
  'Whether feature-news broadcast emails reach this account. Service notices ignore it.';
comment on column public.profiles.email_unsubscribe_token is
  'Secret in the unsubscribe link of broadcast emails. Server-only writes.';

-- Own profile: the email choice joins the notification choices.
grant update (broadcast_emails) on public.profiles to authenticated;
