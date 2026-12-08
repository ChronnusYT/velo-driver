-- Velo 23 - Paradas na corrida (até 2, como na Uber)
-- Pode rodar mais de uma vez.
--
-- O passageiro pode incluir até 2 paradas entre o embarque e o destino.
-- Preço: soma de todos os trechos (embarque → parada 1 → parada 2 → destino)
--        + 3 minutos por parada + taxa por parada (fare_settings.stop_fee_cents, padrão R$ 2,00).
-- O motorista vê as paradas na oferta e durante a corrida.

alter table public.rides add column if not exists stops jsonb not null default '[]'::jsonb;
alter table public.fare_settings add column if not exists stop_fee_cents integer not null default 200
  check (stop_fee_cents between 0 and 2000);

-- valida e normaliza a lista de paradas: [{lat, lng, address}], no máximo 2
create or replace function public.clean_stops(p_stops jsonb)
returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  v jsonb := '[]'::jsonb;
  s jsonb;
begin
  if p_stops is null or jsonb_typeof(p_stops) <> 'array' then return v; end if;
  if jsonb_array_length(p_stops) > 2 then raise exception 'No máximo 2 paradas'; end if;
  for s in select * from jsonb_array_elements(p_stops) loop
    if (s ->> 'lat') is null or (s ->> 'lng') is null
       or (s ->> 'lat')::double precision not between -90 and 90
       or (s ->> 'lng')::double precision not between -180 and 180 then
      raise exception 'Parada com localização inválida';
    end if;
    v := v || jsonb_build_array(jsonb_build_object(
      'lat', round((s ->> 'lat')::numeric, 6), 'lng', round((s ->> 'lng')::numeric, 6),
      'address', left(coalesce(s ->> 'address', ''), 300)));
  end loop;
  return v;
end;
$$;

-- distância da rota passando pelas paradas (em linha reta × 1,3, como o resto do app)
create or replace function public.route_km(p_origin_lat double precision, p_origin_lng double precision,
                                           p_dest_lat double precision, p_dest_lng double precision,
                                           p_stops jsonb)
returns numeric
language plpgsql immutable set search_path = ''
as $$
declare
  v_lat double precision := p_origin_lat;
  v_lng double precision := p_origin_lng;
  v_km double precision := 0;
  s jsonb;
begin
  for s in select * from jsonb_array_elements(coalesce(p_stops, '[]'::jsonb)) loop
    v_km := v_km + public.haversine_km(v_lat, v_lng, (s ->> 'lat')::double precision, (s ->> 'lng')::double precision);
    v_lat := (s ->> 'lat')::double precision;
    v_lng := (s ->> 'lng')::double precision;
  end loop;
  v_km := v_km + public.haversine_km(v_lat, v_lng, p_dest_lat, p_dest_lng);
  return round((v_km * 1.3)::numeric, 2);
end;
$$;

-- preço base por categoria com paradas (sem dinâmica)
create or replace function public.estimate_fares_stops(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  s public.fare_settings;
  v_stops jsonb := public.clean_stops(p_stops);
  v_n integer;
  v_km numeric;
  v_min integer;
  v_raw integer;
begin
  select * into s from public.fare_settings where id = 1;
  v_n := jsonb_array_length(v_stops);
  v_km := public.route_km(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, v_stops);
  v_min := greatest(1, ceil(v_km / 25.0 * 60))::integer + 3 * v_n;
  v_raw := s.base_fare_cents + round(v_km * s.per_km_cents)::integer + v_min * s.per_min_cents
           + v_n * coalesce(s.stop_fee_cents, 200);

  return query
  select e.category, e.name, e.description, e.active,
         greatest(c.min_fare_cents, s.min_fare_cents, round(v_raw * c.multiplier)::integer),
         v_km, v_min, e.drivers_nearby, e.eta_minutes
    from public.estimate_fares(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng) e
    join public.ride_categories c on c.code = e.category;
end;
$$;

-- para o app do passageiro: com paradas e com dinâmica (mesmas colunas da v2)
create or replace function public.estimate_fares_v3(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb)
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
    from public.estimate_fares_stops(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, p_stops) e;
end;
$$;

create or replace function public.request_ride_v3(
  p_origin_lat double precision, p_origin_lng double precision, p_origin_address text,
  p_dest_lat   double precision, p_dest_lng   double precision, p_dest_address   text,
  p_payment_method text default 'cash',
  p_category text default 'carro',
  p_stops jsonb default '[]'::jsonb)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_stops jsonb := public.clean_stops(p_stops);
  e record;
  s public.fare_settings;
  r public.rides;
begin
  if v_uid is null then raise exception 'Faça login para pedir corrida'; end if;
  if p_payment_method not in ('cash', 'pix') then raise exception 'Forma de pagamento inválida'; end if;
  if p_origin_lat not between -90 and 90 or p_dest_lat not between -90 and 90
     or p_origin_lng not between -180 and 180 or p_dest_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  if exists (select 1 from public.rides where passenger_id = v_uid
             and status in ('requested', 'accepted', 'arriving', 'in_progress')) then
    raise exception 'Você já tem uma corrida em andamento';
  end if;

  select * into e from public.estimate_fares_stops(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, v_stops) f
   where f.category = p_category;
  if not found then raise exception 'Categoria inválida'; end if;
  if not e.active then raise exception 'Esta categoria ainda não está disponível'; end if;
  if e.distance_km < 0.3 then raise exception 'Destino muito próximo da origem'; end if;
  if e.distance_km > 150 then raise exception 'Destino fora da área atendida'; end if;

  select * into s from public.fare_settings where id = 1;

  insert into public.rides (passenger_id, origin_lat, origin_lng, origin_address,
                            dest_lat, dest_lng, dest_address,
                            distance_km, est_minutes, fare_cents, commission_cents,
                            payment_method, category, stops)
  values (v_uid, p_origin_lat, p_origin_lng, left(coalesce(p_origin_address, ''), 300),
          p_dest_lat, p_dest_lng, left(coalesce(p_dest_address, ''), 300),
          e.distance_km, e.est_minutes, e.fare_cents,
          round(e.fare_cents * s.commission_pct / 100)::integer,
          p_payment_method, p_category, v_stops)
  returning * into r;
  return r;
end;
$$;

-- ofertas para o motorista com as paradas (v3 + stops)
create or replace function public.list_open_rides_v4()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz,
  category text, category_name text, commission_cents integer, giroback_estimate_cents integer,
  surge_cents integer, stops jsonb)
language sql stable security definer set search_path = ''
as $$
  select v.*, coalesce(r.stops, '[]'::jsonb)
    from public.list_open_rides_v3() v
    join public.rides r on r.id = v.id;
$$;

-- taxa por parada ajustável no painel
create or replace function public.admin_set_stop_fee(p_cents integer)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.fare_settings set stop_fee_cents = p_cents where id = 1;
end;
$$;

revoke execute on function public.estimate_fares_stops(double precision, double precision, double precision, double precision, jsonb) from public, anon;
revoke execute on function public.estimate_fares_v3(double precision, double precision, double precision, double precision, jsonb) from public, anon;
revoke execute on function public.request_ride_v3(double precision, double precision, text, double precision, double precision, text, text, text, jsonb) from public, anon;
revoke execute on function public.list_open_rides_v4() from public, anon;
revoke execute on function public.admin_set_stop_fee(integer) from public, anon;
grant execute on function public.estimate_fares_stops(double precision, double precision, double precision, double precision, jsonb) to authenticated;
grant execute on function public.estimate_fares_v3(double precision, double precision, double precision, double precision, jsonb) to authenticated;
grant execute on function public.request_ride_v3(double precision, double precision, text, double precision, double precision, text, text, text, jsonb) to authenticated;
grant execute on function public.list_open_rides_v4() to authenticated;
grant execute on function public.admin_set_stop_fee(integer) to authenticated;
