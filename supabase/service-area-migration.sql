-- Movable service areas for storm deployments.
-- Run once in the Supabase SQL editor after the other portal migrations.
-- Do not run this from the app. Drew runs it by hand.
--
-- Until this file has been run, the website keeps accepting every customer.
-- After it has been run, enforcement stays OFF until an admin turns it on
-- in the dashboard. Leave that switch off until this version of the site is deployed.

create table if not exists public.service_areas (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  center_lat double precision not null,
  center_lng double precision not null,
  radius_miles numeric not null default 25,
  active boolean not null default true,
  allowed_zips text[] not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint service_areas_radius_positive check (radius_miles > 0 and radius_miles <= 500),
  constraint service_areas_lat_range check (center_lat >= -90 and center_lat <= 90),
  constraint service_areas_lng_range check (center_lng >= -180 and center_lng <= 180)
);

create index if not exists service_areas_active_idx
  on public.service_areas (active);

create table if not exists public.service_area_settings (
  id smallint primary key default 1,
  enforcement_enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint service_area_settings_singleton check (id = 1)
);

insert into public.service_area_settings (id, enforcement_enabled)
values (1, false)
on conflict (id) do nothing;

alter table public.leads
  add column if not exists area_status text,
  add column if not exists area_label text,
  add column if not exists service_area_id uuid,
  add column if not exists is_waitlist boolean not null default false,
  add column if not exists customer_zip text,
  add column if not exists customer_lat double precision,
  add column if not exists customer_lng double precision;

alter table public.leads drop constraint if exists leads_area_status_chk;
alter table public.leads
  add constraint leads_area_status_chk
  check (area_status is null or area_status in ('in_area', 'out_of_area'));

alter table public.leads drop constraint if exists leads_service_area_id_fkey;
alter table public.leads
  add constraint leads_service_area_id_fkey
  foreign key (service_area_id) references public.service_areas (id) on delete set null;

create index if not exists leads_waitlist_idx
  on public.leads (created_at desc)
  where is_waitlist;

create index if not exists leads_area_status_idx
  on public.leads (area_status);

create or replace function public.touch_service_area_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists service_areas_set_updated_at on public.service_areas;
create trigger service_areas_set_updated_at
before update on public.service_areas
for each row
execute procedure public.touch_service_area_updated_at();

drop trigger if exists service_area_settings_set_updated_at on public.service_area_settings;
create trigger service_area_settings_set_updated_at
before update on public.service_area_settings
for each row
execute procedure public.touch_service_area_updated_at();

alter table public.service_areas enable row level security;
alter table public.service_area_settings enable row level security;

-- Visitors can read the active circles so the server (and an early location hint)
-- can validate. They cannot see inactive areas or change anything.
drop policy if exists "Public reads active service areas" on public.service_areas;
create policy "Public reads active service areas"
on public.service_areas
for select
to anon
using (active = true);

drop policy if exists "Admins read service areas" on public.service_areas;
create policy "Admins read service areas"
on public.service_areas
for select
to authenticated
using ((select public.is_portal_admin()));

drop policy if exists "Admins insert service areas" on public.service_areas;
create policy "Admins insert service areas"
on public.service_areas
for insert
to authenticated
with check ((select public.is_portal_admin()));

drop policy if exists "Admins update service areas" on public.service_areas;
create policy "Admins update service areas"
on public.service_areas
for update
to authenticated
using ((select public.is_portal_admin()))
with check ((select public.is_portal_admin()));

drop policy if exists "Admins delete service areas" on public.service_areas;
create policy "Admins delete service areas"
on public.service_areas
for delete
to authenticated
using ((select public.is_portal_admin()));

drop policy if exists "Public reads service area settings" on public.service_area_settings;
create policy "Public reads service area settings"
on public.service_area_settings
for select
to anon, authenticated
using (true);

drop policy if exists "Admins insert service area settings" on public.service_area_settings;
create policy "Admins insert service area settings"
on public.service_area_settings
for insert
to authenticated
with check ((select public.is_portal_admin()));

drop policy if exists "Admins update service area settings" on public.service_area_settings;
create policy "Admins update service area settings"
on public.service_area_settings
for update
to authenticated
using ((select public.is_portal_admin()))
with check ((select public.is_portal_admin()));

revoke insert, update, delete on public.service_areas from anon;
revoke insert, update, delete on public.service_area_settings from anon;
grant select on public.service_areas to anon, authenticated;
grant insert, update, delete on public.service_areas to authenticated;
grant select on public.service_area_settings to anon, authenticated;
grant insert, update on public.service_area_settings to authenticated;

-- True when a public (non service-role) caller must not create a vehicle job directly.
-- The website API checks the address first, then registers with the service role.
-- While enforcement is off, or no area is active, public registration works as before.
create or replace function public.service_area_blocks_public_registration()
returns boolean
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_role text;
begin
  v_role := coalesce(
    auth.role(),
    nullif(current_setting('request.jwt.claim.role', true), ''),
    ''
  );
  if v_role = 'service_role' or session_user = 'service_role' then
    return false;
  end if;

  return exists (
    select 1
    from public.service_area_settings s
    where s.id = 1
      and s.enforcement_enabled
  )
  and exists (
    select 1
    from public.service_areas a
    where a.active
  );
end;
$$;

revoke all on function public.service_area_blocks_public_registration() from public;
grant execute on function public.service_area_blocks_public_registration() to anon, authenticated, service_role;

-- Same signature as loaner-registration-migration.sql, plus the service-area guard.
create or replace function public.register_vehicle_public(
  p_customer_name           text,
  p_email                   text,
  p_phone                   text,
  p_year                    text,
  p_make                    text,
  p_model                   text,
  p_plate                   text,
  p_address                 text    default '',
  p_city                    text    default '',
  p_state                   text    default '',
  p_zip                     text    default '',
  p_home_phone              text    default '',
  p_how_heard               text    default '',
  p_vin                     text    default '',
  p_color                   text    default '',
  p_insurance_company       text    default '',
  p_deductible              text    default '',
  p_claim_number            text    default '',
  p_notes                   text    default '',
  p_requires_loaner         boolean default false,
  p_dl_number               text    default '',
  p_dl_state                text    default '',
  p_dl_expiration           text    default '',
  p_loaner_agreement_signed boolean default false,
  p_direction_to_pay_signed boolean default false,
  p_repair_auth_signed      boolean default false,
  p_insurance_auth_name     text    default '',
  p_signature_name          text    default '',
  p_signed_at               timestamptz default now()
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id text;
  v_attempt int := 0;
begin
  if public.service_area_blocks_public_registration() then
    raise exception 'service_area_enforced'
      using errcode = 'P0001',
            hint = 'Register on the website so we can confirm this address is in the current service area.';
  end if;

  loop
    v_id := 'AD-' || upper(substring(md5(random()::text || clock_timestamp()::text), 1, 6));
    exit when not exists (select 1 from public.vehicle_jobs where id = v_id);
    v_attempt := v_attempt + 1;
    if v_attempt > 20 then
      raise exception 'Could not generate a unique job ID';
    end if;
  end loop;

  insert into public.vehicle_jobs (
    id, customer_name, email, phone,
    address, city, state, zip, home_phone, how_heard,
    year, make, model, plate, vin, color,
    insurance_company, deductible, claim_number,
    status, notes, notifications_enabled, notification_channel,
    direction_to_pay_signed, repair_auth_signed,
    insurance_auth_name, signature_name, signed_at, release_form_data
  ) values (
    v_id,
    trim(p_customer_name),
    lower(trim(p_email)),
    trim(coalesce(p_phone, '')),
    trim(coalesce(p_address, '')),
    trim(coalesce(p_city, '')),
    trim(coalesce(p_state, '')),
    trim(coalesce(p_zip, '')),
    trim(coalesce(p_home_phone, '')),
    trim(coalesce(p_how_heard, '')),
    trim(p_year),
    trim(p_make),
    trim(p_model),
    upper(trim(p_plate)),
    trim(coalesce(p_vin, '')),
    trim(coalesce(p_color, '')),
    trim(coalesce(p_insurance_company, '')),
    trim(coalesce(p_deductible, '')),
    trim(coalesce(p_claim_number, '')),
    'Estimate',
    trim(coalesce(p_notes, '')),
    true,
    'email',
    coalesce(p_direction_to_pay_signed, false),
    coalesce(p_repair_auth_signed, false),
    trim(coalesce(p_insurance_auth_name, '')),
    trim(coalesce(p_signature_name, '')),
    coalesce(p_signed_at, now()),
    case
      when coalesce(p_requires_loaner, false) then jsonb_build_object(
        'loanerAgreement',
        jsonb_strip_nulls(jsonb_build_object(
          'loanerProvided', true,
          'requestedAtRegistration', true,
          'termsAccepted', coalesce(p_loaner_agreement_signed, false),
          'signatureName', nullif(trim(coalesce(p_signature_name, '')), ''),
          'signedAt', coalesce(p_signed_at, now()),
          'dlNumber', nullif(trim(coalesce(p_dl_number, '')), ''),
          'dlState', nullif(trim(coalesce(p_dl_state, '')), ''),
          'dlExpiration', nullif(trim(coalesce(p_dl_expiration, '')), '')
        ))
      )
      else null
    end
  );

  return v_id;
end;
$$;
