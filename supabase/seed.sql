-- Example Instances rows (Red61 hostname -> currency). detectCurrency() in
-- packages/core already falls back to AUD for .com.au and GBP for .co.uk,
-- so only add rows here for instances that need an explicit override.
insert into
  public.instances (hostname, currency_code, currency_symbol)
values
  ('reports.red61.com', 'USD', '$'),
  ('af.reports.red61.com.au', 'AUD', '$'),
  ('reports.red61.co.uk', 'GBP', '£')
on conflict (hostname) do nothing;
