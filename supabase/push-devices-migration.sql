-- Admin iOS push device tokens.
-- Drew: run this in the Supabase SQL editor. Do not apply it from CI.
-- The API uses the service role. anon and authenticated have no policies, so RLS denies them.

create table if not exists public.push_devices (
  id bigint generated always as identity primary key,
  token text not null,
  platform text not null default 'ios',
  created_at timestamptz not null default now(),
  last_seen timestamptz not null default now(),
  constraint push_devices_token_unique unique (token),
  constraint push_devices_platform_check check (platform in ('ios', 'android'))
);

comment on table public.push_devices is
  'APNs device tokens for the admin iOS app. Service role writes only.';

alter table public.push_devices enable row level security;
alter table public.push_devices force row level security;

revoke all on table public.push_devices from public, anon, authenticated;
grant select, insert, update, delete on table public.push_devices to service_role;

grant usage, select on sequence public.push_devices_id_seq to service_role;
