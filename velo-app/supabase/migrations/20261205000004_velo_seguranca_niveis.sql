-- =====================================================================
-- Velo 08 - Segurança, níveis e termos
-- * Botão de pânico: passageiro ou motorista registra uma emergência
--   com a posição; o painel vê em tempo real e marca como resolvida.
-- * Níveis do motorista (Bronze, Prata, Ouro, Diamante) calculados por
--   corridas, km com passageiro, nota e tempo de casa.
-- * Aceite dos termos de uso gravado no cadastro (data e versão).
-- * Painel pode alterar tarifa, Giro-Back e regras do Velo Carry.
-- Não apaga nada. Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Termos de uso
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists terms_accepted_at timestamptz;
alter table public.profiles add column if not exists terms_version text;
grant select (terms_accepted_at, terms_version) on public.profiles to authenticated;

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := coalesce(new.raw_user_meta_data ->> 'role', 'passenger');
  v_terms text := new.raw_user_meta_data ->> 'terms_version';
begin
  if v_role not in ('passenger', 'driver') then
    v_role := 'passenger';
  end if;

  insert into public.profiles (id, full_name, phone, role, terms_accepted_at, terms_version)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', ''),
          new.raw_user_meta_data ->> 'phone',
          v_role,
          case when v_terms is not null then now() end,
          left(v_terms, 20));

  if v_role = 'driver' then
    insert into public.drivers (id) values (new.id);
  end if;
  return new;
end;
$$;

-- quem já tinha conta aceita a versão nova pelo app
create or replace function public.accept_terms(p_version text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if coalesce(trim(p_version), '') = '' then raise exception 'Versão inválida'; end if;
  update public.profiles
     set terms_accepted_at = now(), terms_version = left(p_version, 20)
   where id = auth.uid();
end;
$$;

-- ---------------------------------------------------------------------
-- Botão de pânico
-- ---------------------------------------------------------------------
create table if not exists public.panic_alerts (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id),
  ride_id      uuid references public.rides (id),
  role         text not null check (role in ('passenger', 'driver')),
  lat          double precision,
  lng          double precision,
  status       text not null default 'open' check (status in ('open', 'resolved')),
  note         text,
  created_at   timestamptz not null default now(),
  resolved_at  timestamptz,
  resolved_by  uuid references public.profiles (id)
);
create index if not exists panic_alerts_open_idx on public.panic_alerts (created_at desc) where status = 'open';

alter table public.panic_alerts enable row level security;
revoke all on public.panic_alerts from anon, authenticated;
grant select on public.panic_alerts to authenticated;

drop policy if exists panic_select on public.panic_alerts;
create policy panic_select on public.panic_alerts for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.trigger_panic(
  p_ride_id uuid default null,
  p_lat double precision default null,
  p_lng double precision default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_role text;
  v_ride uuid;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Faça login'; end if;

  -- só vincula a corrida se a pessoa participa dela
  select id, case when passenger_id = v_uid then 'passenger' else 'driver' end
    into v_ride, v_role
    from public.rides
   where id = p_ride_id and (passenger_id = v_uid or driver_id = v_uid);

  if v_role is null then
    select case when role = 'driver' then 'driver' else 'passenger' end
      into v_role from public.profiles where id = v_uid;
  end if;

  -- evita alerta duplicado por toque repetido: reaproveita o aberto dos últimos 2 minutos
  select id into v_id from public.panic_alerts
   where user_id = v_uid and status = 'open' and created_at > now() - interval '2 minutes'
   order by created_at desc limit 1;

  if v_id is not null then
    update public.panic_alerts
       set lat = coalesce(p_lat, lat), lng = coalesce(p_lng, lng), ride_id = coalesce(v_ride, ride_id)
     where id = v_id;
    return v_id;
  end if;

  insert into public.panic_alerts (user_id, ride_id, role, lat, lng)
  values (v_uid, v_ride, v_role, p_lat, p_lng)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.admin_resolve_panic(p_id uuid, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.panic_alerts
     set status = 'resolved', resolved_at = now(), resolved_by = auth.uid(),
         note = nullif(trim(coalesce(p_note, '')), '')
   where id = p_id and status = 'open';
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.panic_alerts;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- Níveis do motorista
-- ---------------------------------------------------------------------
-- Diamante: 1.000 corridas, nota 4,9, 12 meses
-- Ouro:       500 corridas, nota 4,8,  6 meses
-- Prata:      100 corridas, nota 4,6,  2 meses
-- Bronze:     ao ser aprovado
create or replace function public.driver_level(p_driver uuid default null)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_id uuid := coalesce(p_driver, auth.uid());
  d public.drivers;
  v_rides integer;
  v_km numeric;
  v_months integer;
  v_level text := 'bronze';
  v_next text;
  v_need_rides integer;
  v_need_rating numeric;
  v_need_months integer;
begin
  if v_id is null then raise exception 'Faça login'; end if;
  if v_id <> auth.uid() and not public.is_admin() then
    raise exception 'Sem permissão';
  end if;

  select * into d from public.drivers where id = v_id;
  if not found then return null; end if;

  select count(*), coalesce(round(sum(meter_km), 1), 0)
    into v_rides, v_km
    from public.rides where driver_id = v_id and status = 'completed';
  v_months := (extract(year from age(now(), d.created_at)) * 12
               + extract(month from age(now(), d.created_at)))::integer;

  if v_rides >= 1000 and d.rating_avg >= 4.9 and v_months >= 12 then v_level := 'diamante';
  elsif v_rides >= 500 and d.rating_avg >= 4.8 and v_months >= 6 then v_level := 'ouro';
  elsif v_rides >= 100 and d.rating_avg >= 4.6 and v_months >= 2 then v_level := 'prata';
  end if;

  case v_level
    when 'bronze' then v_next := 'prata';    v_need_rides := 100;  v_need_rating := 4.6; v_need_months := 2;
    when 'prata'  then v_next := 'ouro';     v_need_rides := 500;  v_need_rating := 4.8; v_need_months := 6;
    when 'ouro'   then v_next := 'diamante'; v_need_rides := 1000; v_need_rating := 4.9; v_need_months := 12;
    else v_next := null;
  end case;

  return jsonb_build_object(
    'level', v_level,
    'rides', v_rides,
    'km', v_km,
    'rating', d.rating_avg,
    'months', v_months,
    'next', v_next,
    'need_rides', v_need_rides,
    'need_rating', v_need_rating,
    'need_months', v_need_months
  );
end;
$$;

-- lista para o painel (um nível por motorista aprovado)
create or replace function public.admin_driver_levels()
returns table (driver_id uuid, level text, rides integer, km numeric)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select d.id, (x.l ->> 'level'), (x.l ->> 'rides')::integer, (x.l ->> 'km')::numeric
      from public.drivers d
      cross join lateral (select public.driver_level(d.id) as l) x;
end;
$$;

-- ---------------------------------------------------------------------
-- Configurações editáveis pelo painel
-- ---------------------------------------------------------------------
alter table public.fare_settings add column if not exists carry_cap_pct numeric(5,2) not null default 15;
alter table public.fare_settings add column if not exists carry_min_week_cents integer not null default 50000;

create or replace function public.admin_update_settings(p jsonb)
returns public.fare_settings
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fare_settings;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.fare_settings set
    base_fare_cents        = coalesce((p ->> 'base_fare_cents')::integer, base_fare_cents),
    per_km_cents           = coalesce((p ->> 'per_km_cents')::integer, per_km_cents),
    per_min_cents          = coalesce((p ->> 'per_min_cents')::integer, per_min_cents),
    min_fare_cents         = coalesce((p ->> 'min_fare_cents')::integer, min_fare_cents),
    commission_pct         = coalesce((p ->> 'commission_pct')::numeric, commission_pct),
    search_radius_km       = coalesce((p ->> 'search_radius_km')::numeric, search_radius_km),
    giroback_per_km_cents  = coalesce((p ->> 'giroback_per_km_cents')::integer, giroback_per_km_cents),
    giroback_per_min_cents = coalesce((p ->> 'giroback_per_min_cents')::integer, giroback_per_min_cents),
    carry_cap_pct          = coalesce((p ->> 'carry_cap_pct')::numeric, carry_cap_pct),
    carry_min_week_cents   = coalesce((p ->> 'carry_min_week_cents')::integer, carry_min_week_cents),
    updated_at = now()
  where id = 1
  returning * into s;

  if s.base_fare_cents < 0 or s.per_km_cents < 0 or s.per_min_cents < 0 or s.min_fare_cents < 0
     or s.giroback_per_km_cents < 0 or s.giroback_per_min_cents < 0 or s.carry_min_week_cents < 0 then
    raise exception 'Valores não podem ser negativos';
  end if;
  if s.commission_pct not between 0 and 50 then raise exception 'Comissão deve ficar entre 0%% e 50%%'; end if;
  if s.carry_cap_pct not between 0 and 50 then raise exception 'Teto do Velo Carry deve ficar entre 0%% e 50%%'; end if;
  if s.search_radius_km not between 1 and 30 then raise exception 'Raio de busca deve ficar entre 1 e 30 km'; end if;
  return s;
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke execute on function
  public.accept_terms(text),
  public.trigger_panic(uuid, double precision, double precision),
  public.admin_resolve_panic(uuid, text),
  public.driver_level(uuid),
  public.admin_driver_levels(),
  public.admin_update_settings(jsonb)
from public, anon;
grant execute on function
  public.accept_terms(text),
  public.trigger_panic(uuid, double precision, double precision),
  public.admin_resolve_panic(uuid, text),
  public.driver_level(uuid),
  public.admin_driver_levels(),
  public.admin_update_settings(jsonb)
to authenticated;
