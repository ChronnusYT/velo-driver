-- Velo 14 - Dinâmica automática (preço por alta procura)
-- Pode rodar mais de uma vez.
--
-- Como na Uber e na 99 hoje: valor FIXO em reais (+R$ 1, +R$ 2...), não multiplicador.
--  * A cidade é dividida em quadras de ~1 km.
--  * Procura = pessoas olhando preço + pedidos nos últimos 15 min.
--  * Oferta  = motoristas livres e online na quadra.
--  * Procura ÷ oferta define o adicional (faixas configuráveis no painel).
--  * O mapa fica fixo por 6 minutos, para o motorista ter tempo de chegar.
--  * O adicional vai inteiro para o motorista: a comissão VELO não incide sobre ele.
--  * A equipe também cria zonas manuais (show, jogo, chuva forte) com valor e horário.

alter table public.fare_settings add column if not exists surge_enabled boolean not null default true;
alter table public.fare_settings add column if not exists surge_min_demand integer not null default 3 check (surge_min_demand between 1 and 50);
alter table public.fare_settings add column if not exists surge_max_cents integer not null default 800 check (surge_max_cents between 0 and 5000);
-- faixas: [[procura/oferta, centavos], ...] em ordem crescente
alter table public.fare_settings add column if not exists surge_steps jsonb not null
  default '[[1.2, 100], [1.8, 200], [2.5, 350], [3.5, 500]]'::jsonb;
alter table public.rides add column if not exists surge_cents integer not null default 0;

-- Pessoas consultando preço (sinal de procura antes do pedido)
create table if not exists public.demand_pings (
  id         bigint generated always as identity primary key,
  user_id    uuid not null,
  lat        double precision not null,
  lng        double precision not null,
  created_at timestamptz not null default now()
);
create index if not exists demand_pings_time_idx on public.demand_pings (created_at);
alter table public.demand_pings enable row level security;
revoke all on public.demand_pings from anon, authenticated;

-- Zonas calculadas (e o horário do último cálculo)
create table if not exists public.surge_zones (
  cell_lat     double precision not null,
  cell_lng     double precision not null,
  demand       integer not null,
  supply       integer not null,
  amount_cents integer not null,
  computed_at  timestamptz not null default now(),
  primary key (cell_lat, cell_lng)
);
alter table public.surge_zones enable row level security;
revoke all on public.surge_zones from anon, authenticated;

-- Zonas manuais da equipe (evento, chuva...)
create table if not exists public.surge_manual (
  id           uuid primary key default gen_random_uuid(),
  label        text not null,
  lat          double precision not null,
  lng          double precision not null,
  radius_km    numeric(4,2) not null default 1 check (radius_km between 0.2 and 10),
  amount_cents integer not null check (amount_cents between 50 and 5000),
  starts_at    timestamptz not null default now(),
  ends_at      timestamptz not null,
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);
alter table public.surge_manual enable row level security;
revoke all on public.surge_manual from anon, authenticated;

create table if not exists public.surge_state (
  id          integer primary key default 1 check (id = 1),
  computed_at timestamptz not null default 'epoch'
);
insert into public.surge_state (id) values (1) on conflict do nothing;
alter table public.surge_state enable row level security;
revoke all on public.surge_state from anon, authenticated;

-- Recalcula no máximo a cada 6 minutos (ou na hora, se forçado pelo painel)
create or replace function public.refresh_surge(p_force boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fare_settings;
  v_last timestamptz;
begin
  select computed_at into v_last from public.surge_state where id = 1 for update skip locked;
  if not found then return; end if;            -- outro processo está calculando agora
  if not p_force and v_last > now() - interval '6 minutes' then return; end if;
  select * into s from public.fare_settings where id = 1;
  delete from public.surge_zones where true;
  update public.surge_state set computed_at = now() where id = 1;
  if not s.surge_enabled then return; end if;
  delete from public.demand_pings where created_at < now() - interval '1 day';

  insert into public.surge_zones (cell_lat, cell_lng, demand, supply, amount_cents)
  select z.cl, z.cg, z.demand, z.supply,
         least(s.surge_max_cents, coalesce((
           select max((st->>1)::integer) from jsonb_array_elements(s.surge_steps) st
            where z.demand::numeric / greatest(z.supply, 1) >= (st->>0)::numeric), 0))
    from (
      select d.cl, d.cg, d.demand,
             (select count(*) from public.drivers dr
               where dr.is_online and dr.location_updated_at > now() - interval '5 minutes'
                 and round(dr.lat / 0.01) * 0.01 = d.cl and round(dr.lng / 0.01) * 0.01 = d.cg
                 and not exists (select 1 from public.rides rr where rr.driver_id = dr.id
                                  and rr.status in ('accepted', 'arriving', 'in_progress')))::integer as supply
        from (
          select round(x.lat / 0.01) * 0.01 as cl, round(x.lng / 0.01) * 0.01 as cg, count(distinct x.who)::integer as demand
            from (
              select p.lat, p.lng, p.user_id::text as who from public.demand_pings p
               where p.created_at > now() - interval '15 minutes'
              union all
              select r.origin_lat, r.origin_lng, r.passenger_id::text from public.rides r
               where r.created_at > now() - interval '15 minutes'
            ) x
           group by 1, 2
        ) d
       where d.demand >= s.surge_min_demand
    ) z;
  delete from public.surge_zones where amount_cents = 0;
end;
$$;

-- Adicional no ponto de embarque (maior entre zona automática e manual)
create or replace function public.surge_at(p_lat double precision, p_lng double precision)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v integer;
begin
  perform public.refresh_surge(false);
  select greatest(
    coalesce((select amount_cents from public.surge_zones
               where cell_lat = round(p_lat / 0.01) * 0.01 and cell_lng = round(p_lng / 0.01) * 0.01), 0),
    coalesce((select max(m.amount_cents) from public.surge_manual m
               where m.active and now() between m.starts_at and m.ends_at
                 and public.haversine_km(p_lat, p_lng, m.lat, m.lng) <= m.radius_km), 0))
    into v;
  return coalesce(v, 0);
end;
$$;

-- Toda corrida nova recebe o adicional do ponto de embarque (Moto: metade)
create or replace function public.apply_surge()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v integer;
begin
  if not coalesce((select surge_enabled from public.fare_settings where id = 1), false) then return new; end if;
  v := public.surge_at(new.origin_lat, new.origin_lng);
  if coalesce(new.category, 'carro') = 'moto' then v := v / 2; end if;
  if v > 0 then
    new.surge_cents := v;
    new.fare_cents := new.fare_cents + v;   -- comissão já foi calculada sem o adicional
  end if;
  return new;
end;
$$;
drop trigger if exists before_ride_surge on public.rides;
create trigger before_ride_surge before insert on public.rides
for each row execute function public.apply_surge();

-- Preço por categoria já com a dinâmica (e registra a procura)
create or replace function public.estimate_fares_v2(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer, surge_cents integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_s integer;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  -- uma consulta por pessoa a cada 2 minutos conta como procura
  if not exists (select 1 from public.demand_pings where user_id = v_uid and created_at > now() - interval '2 minutes') then
    insert into public.demand_pings (user_id, lat, lng) values (v_uid, p_origin_lat, p_origin_lng);
  end if;
  v_s := case when coalesce((select surge_enabled from public.fare_settings where id = 1), false)
              then public.surge_at(p_origin_lat, p_origin_lng) else 0 end;
  return query
  select e.category, e.name, e.description, e.active,
         e.fare_cents + case when e.category = 'moto' then v_s / 2 else v_s end,
         e.distance_km, e.est_minutes, e.drivers_nearby, e.eta_minutes,
         case when e.category = 'moto' then v_s / 2 else v_s end
    from public.estimate_fares(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng) e;
end;
$$;

-- Mapa da dinâmica para o motorista (e painel)
create or replace function public.surge_map()
returns table (lat double precision, lng double precision, radius_km numeric, amount_cents integer,
               people integer, drivers integer, label text, manual boolean)
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_approved_driver() and not public.is_admin() then
    raise exception 'Apenas motoristas aprovados';
  end if;
  perform public.refresh_surge(false);
  return query
  select z.cell_lat, z.cell_lng, 0.5::numeric, z.amount_cents, z.demand, z.supply, null::text, false
    from public.surge_zones z
  union all
  select m.lat, m.lng, m.radius_km, m.amount_cents, 0, 0, m.label, true
    from public.surge_manual m
   where m.active and now() between m.starts_at and m.ends_at
   order by 4 desc
   limit 80;
end;
$$;

-- Ofertas para o motorista com o valor da dinâmica separado
create or replace function public.list_open_rides_v3()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz,
  category text, category_name text, commission_cents integer, giroback_estimate_cents integer,
  surge_cents integer)
language sql stable security definer set search_path = ''
as $$
  select v.*, coalesce(r.surge_cents, 0)
    from public.list_open_rides_v2() v
    left join public.rides r on r.id = v.id
$$;
revoke all on function public.list_open_rides_v3() from public, anon;
grant execute on function public.list_open_rides_v3() to authenticated;

-- ------------------------------------------------------------------
-- Painel
-- ------------------------------------------------------------------
create or replace function public.admin_save_surge(p jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_steps jsonb := p->'steps';
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if v_steps is not null and (jsonb_typeof(v_steps) <> 'array' or jsonb_array_length(v_steps) = 0
     or exists (select 1 from jsonb_array_elements(v_steps) st
                 where jsonb_typeof(st) <> 'array' or (st->>0)::numeric < 1 or (st->>1)::integer < 0)) then
    raise exception 'Faixas inválidas';
  end if;
  update public.fare_settings set
    surge_enabled    = coalesce((p->>'enabled')::boolean, surge_enabled),
    surge_min_demand = coalesce((p->>'min_demand')::integer, surge_min_demand),
    surge_max_cents  = coalesce((p->>'max_cents')::integer, surge_max_cents),
    surge_steps      = coalesce(v_steps, surge_steps)
  where id = 1;
  perform public.refresh_surge(true);
end;
$$;

create or replace function public.admin_save_surge_zone(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if coalesce(trim(p->>'label'), '') = '' then raise exception 'Dê um nome à zona'; end if;
  if (p->>'ends_at')::timestamptz <= coalesce((p->>'starts_at')::timestamptz, now()) then
    raise exception 'O fim precisa ser depois do início';
  end if;
  insert into public.surge_manual (label, lat, lng, radius_km, amount_cents, starts_at, ends_at)
  values (left(trim(p->>'label'), 80), (p->>'lat')::double precision, (p->>'lng')::double precision,
          coalesce((p->>'radius_km')::numeric, 1), (p->>'amount_cents')::integer,
          coalesce((p->>'starts_at')::timestamptz, now()), (p->>'ends_at')::timestamptz)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.admin_end_surge_zone(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.surge_manual set active = false where id = p_id;
end;
$$;

create or replace function public.admin_surge_overview()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare s public.fare_settings;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  perform public.refresh_surge(false);
  select * into s from public.fare_settings where id = 1;
  return jsonb_build_object(
    'enabled', s.surge_enabled, 'min_demand', s.surge_min_demand, 'max_cents', s.surge_max_cents, 'steps', s.surge_steps,
    'computed_at', (select computed_at from public.surge_state where id = 1),
    'zones', coalesce((select jsonb_agg(to_jsonb(z) order by z.amount_cents desc) from public.surge_zones z), '[]'::jsonb),
    'manual', coalesce((select jsonb_agg(to_jsonb(m) order by m.starts_at desc) from public.surge_manual m
                         where m.active and m.ends_at > now()), '[]'::jsonb),
    'rides_today_with_surge', (select count(*) from public.rides where surge_cents > 0
                                and created_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza'),
    'surge_today_cents', (select coalesce(sum(surge_cents), 0) from public.rides where status = 'completed' and surge_cents > 0
                                and created_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza')
  );
end;
$$;

revoke all on function public.refresh_surge(boolean) from public, anon, authenticated;
revoke all on function public.surge_at(double precision, double precision) from public, anon, authenticated;
revoke all on function public.apply_surge() from public, anon, authenticated;
revoke all on function public.estimate_fares_v2(double precision, double precision, double precision, double precision) from public, anon;
revoke all on function public.surge_map() from public, anon;
revoke all on function public.admin_save_surge(jsonb) from public, anon;
revoke all on function public.admin_save_surge_zone(jsonb) from public, anon;
revoke all on function public.admin_end_surge_zone(uuid) from public, anon;
revoke all on function public.admin_surge_overview() from public, anon;
grant execute on function public.estimate_fares_v2(double precision, double precision, double precision, double precision) to authenticated;
grant execute on function public.surge_map() to authenticated;
grant execute on function public.admin_save_surge(jsonb) to authenticated;
grant execute on function public.admin_save_surge_zone(jsonb) to authenticated;
grant execute on function public.admin_end_surge_zone(uuid) to authenticated;
grant execute on function public.admin_surge_overview() to authenticated;
