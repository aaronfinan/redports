-- share_report and claim_pending_report_shares read auth.users to check
-- that an address is confirmed, but service_role can't read auth.users,
-- so sharing failed with "permission denied for table users". They now run
-- as their owner, like handle_new_user. Only service_role may call them
-- (0008), and search_path is already empty.

alter function public.share_report(uuid, uuid, text, integer, integer) security definer;
alter function public.claim_pending_report_shares(uuid) security definer;
