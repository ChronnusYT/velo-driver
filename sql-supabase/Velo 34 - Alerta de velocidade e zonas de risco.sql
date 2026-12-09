-- Velo 34 - Alerta de velocidade e zonas de risco
-- Pode rodar mais de uma vez.
--
-- Zonas de risco: áreas de atenção cadastradas pela VELO. O painel passa a
-- gerenciá-las (por enquanto o cadastro é por SQL, com as RPCs abaixo).
-- Eventos de segurança ficam registrados para o atendimento, e a passageira
-- é avisada por push quando o motorista entra numa zona de risco.
-- O alerta de velocidade (acima de 80 km/h) é só do motorista.

create table if not exists public.risk_zones (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  lat double precision not null check (lat between -90 and 90),
  lng double precision not null check (lng between -180 and 180),
  radius_m integer not null default 300 check (radius_m between 50 and 5000),
  level text not null default 'atencao' check (level in ('atencao', 'alto')),
  active boolean not null default true,
  created_by uuid references public.profiles (id),
  created_at timestamptz not null default now()
);
create index if not exists risk_zones_active_idx on public.risk_zones (active);

create table if not exists public.safety_events (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid references public.rides (id),
  kind text not null check (kind in ('speed', 'risk_zone')),
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists safety_events_ride_idx
  on public.safety_events (ride_id, created_at desc);

alter table public.risk_zones enable row level security;
alter table public.safety_events enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'risk_zones' and policyname = 'risk_zones_leitura'
  ) then
    create policy risk_zones_leitura on public.risk_zones
      for select using (true);
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'safety_events' and policyname = 'safety_events_admin'
  ) then
    create policy safety_events_admin on public.safety_events
      for select using (public.is_admin());
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'safety_events' and policyname = 'safety_events_partes'
  ) then
    create policy safety_events_partes on public.safety_events
      for select using (
        exists (select 1 from public.rides r where r.id = safety_events.ride_id
                 and (r.passenger_id = auth.uid() or r.driver_id = auth.uid()))
      );
  end if;
end $$;

-- Zonas ativas a até p_km da posição, ordenadas por distância.
create or replace function public.risk_zones_near(
  p_lat double precision, p_lng double precision, p_km double precision default 2
)
returns table (
  id uuid, name text, lat double precision, lng double precision,
  radius_m integer, level text, distance_m double precision
)
language sql stable security definer set search_path = ''
as $$
  select z.id, z.name, z.lat, z.lng, z.radius_m, z.level,
         (public.haversine_km(p_lat, p_lng, z.lat, z.lng) * 1000)::double precision as distance_m
    from public.risk_zones z
   where z.active
     and public.haversine_km(p_lat, p_lng, z.lat, z.lng) <= p_km
   order by distance_m;
$$;

-- Registra um evento de segurança. Zona de risco: avisa a passageira por push
-- (o alerta de velocidade é só do motorista).
create or replace function public.log_safety_event(
  p_ride_id uuid, p_kind text, p_details jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_id uuid;
  v_token text;
begin
  select * into r from public.rides where id = p_ride_id;
  if not found or (r.passenger_id is distinct from v_uid and r.driver_id is distinct from v_uid) then
    raise exception 'Sem permissão para esta corrida';
  end if;
  if p_kind not in ('speed', 'risk_zone') then
    raise exception 'Tipo de evento inválido';
  end if;
  insert into public.safety_events (ride_id, kind, details)
  values (p_ride_id, p_kind, coalesce(p_details, '{}'::jsonb))
  returning id into v_id;
  if p_kind = 'risk_zone' and v_uid = r.driver_id then
    select push_token into v_token from public.profiles where id = r.passenger_id;
    if v_token is not null and to_regprocedure('public.send_expo_push(jsonb)') is not null then
      perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
        'to', v_token,
        'title', 'Zona de atenção',
        'body', 'O motorista entrou numa zona de atenção da VELO. Acompanhe a viagem pelo app.',
        'sound', 'default', 'priority', 'high', 'channelId', 'corridas',
        'data', jsonb_build_object('type', 'risk_zone', 'rideId', p_ride_id)
      )));
    end if;
  end if;
  return v_id;
end;
$$;

-- Cadastro de zona (admin; o painel passa a chamar esta RPC).
create or replace function public.admin_set_risk_zone(
  p_name text, p_lat double precision, p_lng double precision,
  p_radius_m integer default 300, p_level text default 'atencao', p_id uuid default null
)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  if p_radius_m not between 50 and 5000 then
    raise exception 'Raio entre 50 e 5000 metros';
  end if;
  if p_level not in ('atencao', 'alto') then
    raise exception 'Nível inválido';
  end if;
  if p_id is null then
    insert into public.risk_zones (name, lat, lng, radius_m, level, created_by)
    values (left(p_name, 120), p_lat, p_lng, p_radius_m, p_level, auth.uid())
    returning id into v_id;
  else
    update public.risk_zones
       set name = left(p_name, 120), lat = p_lat, lng = p_lng,
           radius_m = p_radius_m, level = p_level
     where id = p_id
     returning id into v_id;
    if v_id is null then raise exception 'Zona não encontrada'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.admin_remove_risk_zone(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.risk_zones set active = false where id = p_id;
end;
$$;

revoke execute on function public.risk_zones_near(double precision, double precision, double precision) from public, anon;
revoke execute on function public.log_safety_event(uuid, text, jsonb) from public, anon;
revoke execute on function public.admin_set_risk_zone(text, double precision, double precision, integer, text, uuid) from public, anon;
revoke execute on function public.admin_remove_risk_zone(uuid) from public, anon;
grant execute on function public.risk_zones_near(double precision, double precision, double precision) to authenticated;
grant execute on function public.log_safety_event(uuid, text, jsonb) to authenticated;
grant execute on function public.admin_set_risk_zone(text, double precision, double precision, integer, text, uuid) to authenticated;
grant execute on function public.admin_remove_risk_zone(uuid) to authenticated;

-- Conferência (só leitura): zonas ativas e últimos eventos.
-- select id, name, lat, lng, radius_m, level from public.risk_zones where active;
-- select ride_id, kind, details, created_at from public.safety_events order by created_at desc limit 10;
