-- Velo 60 - Motivos da dinâmica na estimativa e na oferta
-- Pacote 61 (19/12/2026). Quem roda no Supabase é o Riccardo.
-- O que faz:
--   1) estimate_fares_v5 = estimate_fares_v4 + dynamic_reasons +
--      dynamic_multiplier (efetivo, já com teto de viagem longa).
--      Não muda preço: reaproveita a v4 linha a linha.
--   2) ride_dynamic_info(p_ride_id): motivos/multiplicador/addicional
--      gravados na corrida, para o cartão de oferta do motorista.
-- Travas (padrão Velo 48): pré-condições ausentes abortam tudo.
-- Idempotente: pode rodar de novo sem efeito colateral.

begin;

-- Query 1: travas de pré-condição
do $$
begin
  if to_regprocedure('public.estimate_fares_v4(double precision,double precision,double precision,double precision,jsonb,numeric,numeric)') is null then
    raise exception 'Velo 60: estimate_fares_v4 não existe (rode o Velo 54 antes)';
  end if;
  if to_regprocedure('public.dynamic_rules_multiplier(double precision,double precision)') is null then
    raise exception 'Velo 60: dynamic_rules_multiplier não existe (rode o Velo 47 antes)';
  end if;
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'rides'
                    and column_name = 'dynamic_reasons') then
    raise exception 'Velo 60: rides.dynamic_reasons não existe (rode o Velo 48 antes)';
  end if;
end $$;

-- Query 2: estimativa com motivos (mesmo preço da v4)
create or replace function public.estimate_fares_v5(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb,
  p_route_km   numeric default null,
  p_route_minutes numeric default null)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer, surge_cents integer,
  dynamic_reasons jsonb, dynamic_multiplier numeric)
language plpgsql security definer set search_path = ''
as $$
declare
  v_reasons jsonb;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  v_reasons := coalesce(
    public.dynamic_rules_multiplier(p_origin_lat, p_origin_lng) -> 'reasons',
    '[]'::jsonb);
  return query
  select e.category, e.name, e.description, e.active,
         e.fare_cents, e.distance_km, e.est_minutes,
         e.drivers_nearby, e.eta_minutes, e.surge_cents,
         case when coalesce(e.surge_cents, 0) > 0
              then v_reasons else '[]'::jsonb end,
         case when coalesce(e.surge_cents, 0) > 0
                   and e.fare_cents - e.surge_cents > 0
              then round(e.fare_cents::numeric
                         / (e.fare_cents - e.surge_cents), 2)
              else 1.0 end
    from public.estimate_fares_v4(
           p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng,
           p_stops, p_route_km, p_route_minutes) e;
end;
$$;
revoke all on function public.estimate_fares_v5(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) from public, anon;
grant execute on function public.estimate_fares_v5(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) to authenticated;

-- Query 3: motivos gravados numa corrida (oferta do motorista)
create or replace function public.ride_dynamic_info(p_ride_id uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r record;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  select passenger_id, driver_id, status, dynamic_reasons,
         dynamic_multiplier, dynamic_cents, surge_cents
    into r from public.rides where id = p_ride_id;
  if not found then return null; end if;
  -- Passageiro/motorista da corrida, ou motorista aprovado vendo a
  -- oferta ainda aberta. Nada além dos motivos do preço.
  if r.passenger_id <> v_uid
     and coalesce(r.driver_id, v_uid) <> v_uid
     and not (r.status = 'requested' and exists (
       select 1 from public.drivers d
        where d.id = v_uid)) then
    raise exception 'Sem acesso a esta corrida';
  end if;
  return jsonb_build_object(
    'reasons', coalesce(r.dynamic_reasons, '[]'::jsonb),
    'multiplier', r.dynamic_multiplier,
    'cents', coalesce(r.dynamic_cents, r.surge_cents, 0));
end;
$$;
revoke all on function public.ride_dynamic_info(uuid) from public, anon;
grant execute on function public.ride_dynamic_info(uuid) to authenticated;

commit;

-- Query 4 (conferência, só leitura): funções criadas
-- select proname, pg_get_function_identity_arguments(oid) as args
--   from pg_proc
--  where pronamespace = 'public'::regnamespace
--    and proname in ('estimate_fares_v5', 'ride_dynamic_info');
-- Esperado: 2 linhas.

-- Query 5 (conferência, só leitura): últimas corridas com dinâmica
-- select created_at, fare_cents, surge_cents, dynamic_multiplier,
--        dynamic_reasons
--   from public.rides
--  where coalesce(surge_cents, 0) > 0
--  order by created_at desc limit 5;
