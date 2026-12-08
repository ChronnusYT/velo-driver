-- =====================================================================
-- Velo 07 - Taxímetro Giro-Back
-- Giro-Back = compensação extra para o MOTORISTA, além do valor da corrida.
-- Funciona como um taxímetro: conta km (pelo GPS) e minutos SOMENTE com o
-- passageiro a bordo (status in_progress: de "Passageiro embarcou" até
-- "Finalizar"). O caminho até o embarque NÃO conta.
-- O preço da corrida para o passageiro não muda.
-- Os valores por km/minuto ficam em fare_settings (ajuste quando decidir).
-- =====================================================================

-- valores do Giro-Back (centavos). Exemplo inicial: R$ 0,10 por km, R$ 0,00 por minuto.
alter table public.fare_settings
  add column if not exists giroback_per_km_cents  integer not null default 10 check (giroback_per_km_cents >= 0),
  add column if not exists giroback_per_min_cents integer not null default 0  check (giroback_per_min_cents >= 0);

-- taxímetro da corrida
alter table public.rides
  add column if not exists meter_km       numeric(9,3) not null default 0,
  add column if not exists meter_last_lat double precision,
  add column if not exists meter_last_lng double precision,
  add column if not exists meter_last_at  timestamptz,
  add column if not exists trip_minutes   integer,
  add column if not exists giroback_cents integer not null default 0;

-- Soma o trecho percorrido desde o último ponto, só se a corrida estiver em viagem.
-- Filtros: ignora tremida do GPS (< 15 m) e saltos impossíveis (> 160 km/h).
create or replace function public.meter_tick(p_driver uuid, p_lat double precision, p_lng double precision)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.rides;
  v_km double precision;
  v_secs double precision;
begin
  select * into r from public.rides
   where driver_id = p_driver and status = 'in_progress'
   for update;
  if not found then return; end if;

  if r.meter_last_lat is null then
    update public.rides set meter_last_lat = p_lat, meter_last_lng = p_lng, meter_last_at = now()
     where id = r.id;
    return;
  end if;

  v_km := public.haversine_km(r.meter_last_lat, r.meter_last_lng, p_lat, p_lng);
  v_secs := greatest(1, extract(epoch from (now() - r.meter_last_at)));

  if v_km < 0.015 then
    return; -- parado ou tremida do GPS: mantém o último ponto
  end if;

  if v_km / v_secs * 3600 > 160 then
    -- salto de GPS: reposiciona sem contar
    update public.rides set meter_last_lat = p_lat, meter_last_lng = p_lng, meter_last_at = now()
     where id = r.id;
    return;
  end if;

  update public.rides
     set meter_km = meter_km + v_km,
         meter_last_lat = p_lat, meter_last_lng = p_lng, meter_last_at = now()
   where id = r.id;
end;
$$;

revoke execute on function public.meter_tick(uuid, double precision, double precision) from public, anon, authenticated;

-- posição do motorista agora também alimenta o taxímetro
create or replace function public.update_driver_location(
  p_lat double precision, p_lng double precision)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  update public.drivers
     set lat = p_lat, lng = p_lng, location_updated_at = now()
   where id = auth.uid();
  perform public.meter_tick(auth.uid(), p_lat, p_lng);
end;
$$;

-- avanço de status: liga o taxímetro no embarque e fecha o Giro-Back no fim
create or replace function public.advance_ride(p_ride_id uuid)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  d public.drivers;
  s public.fare_settings;
  v_min integer;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.driver_id is distinct from v_uid then
    raise exception 'Sem permissão para esta corrida';
  end if;

  if r.status = 'accepted' then
    update public.rides set status = 'arriving' where id = p_ride_id returning * into r;

  elsif r.status = 'arriving' then
    -- passageiro embarcou: taxímetro começa do ponto atual do motorista
    select * into d from public.drivers where id = v_uid;
    update public.rides
       set status = 'in_progress', started_at = now(),
           meter_km = 0,
           meter_last_lat = coalesce(d.lat, r.origin_lat),
           meter_last_lng = coalesce(d.lng, r.origin_lng),
           meter_last_at = now()
     where id = p_ride_id returning * into r;

  elsif r.status = 'in_progress' then
    -- último ponto antes de fechar
    select * into d from public.drivers where id = v_uid;
    if d.lat is not null then
      perform public.meter_tick(v_uid, d.lat, d.lng);
      select * into r from public.rides where id = p_ride_id;
    end if;
    select * into s from public.fare_settings where id = 1;
    v_min := greatest(1, ceil(extract(epoch from (now() - coalesce(r.started_at, now()))) / 60))::integer;
    update public.rides
       set status = 'completed', completed_at = now(),
           trip_minutes = v_min,
           giroback_cents = round(r.meter_km * s.giroback_per_km_cents)::integer
                            + v_min * s.giroback_per_min_cents
     where id = p_ride_id returning * into r;
  else
    raise exception 'Status atual não permite avançar';
  end if;
  return r;
end;
$$;

-- resumo do Giro-Back do motorista logado (hoje e total)
create or replace function public.my_giroback()
returns table (today_cents bigint, today_km numeric, total_cents bigint, total_km numeric)
language sql stable security definer set search_path = ''
as $$
  select
    coalesce(sum(giroback_cents) filter (where completed_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza'), 0),
    coalesce(round(sum(meter_km) filter (where completed_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza'), 1), 0),
    coalesce(sum(giroback_cents), 0),
    coalesce(round(sum(meter_km), 1), 0)
  from public.rides
  where driver_id = auth.uid() and status = 'completed';
$$;

revoke execute on function public.my_giroback() from public, anon;
grant execute on function public.my_giroback() to authenticated;
