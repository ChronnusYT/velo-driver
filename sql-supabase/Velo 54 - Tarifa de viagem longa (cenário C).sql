-- Velo 54 - Tarifa de viagem longa (cenário C)
-- Pode rodar mais de uma vez. Não apaga nada. Transacional: se qualquer
-- trava falhar, nada muda.
--
-- Cenário C: acima de certos limites, km e minuto excedentes custam
-- menos (faixas), e a Dinâmica tem teto em viagem longa:
--   km:      até long_distance_km (100) a per_km_cents (R$ 1,60);
--            excedente a long_per_km_cents (R$ 1,50).
--   tempo:   até long_duration_min (90) a per_min_cents (R$ 0,25);
--            excedente a long_per_min_cents (R$ 0,20).
--   dinâmica: distância > long_dynamic_km (50) limita o multiplicador
--            a long_dynamic_cap (1,15x) — só nas funções novas v4.
-- Valores editáveis no painel via admin_set_long_fare(jsonb).
--
-- Medição (fare_measure_km_min):
--   reta (soma haversine das pernas, com paradas) <= 30 km:
--     legado EXATO (km = round(reta x 1,3, 2); min = ceil(km/25 x 60),
--     mínimo 1) — preço urbano intocado, mesmo se o app mandar rota.
--   reta > 30 km:
--     km = rota do app se plausível (entre reta x 0,98 e reta x 1,6);
--          senão round(reta x 1,15, 2) (estrada tende a ser mais
--          direta que o fator urbano 1,3).
--     min = duração da rota se plausível (velocidade média entre
--          5 e 120 km/h); senão estimativa por trechos
--          (30 km a 25 km/h + excedente a 65 km/h).
--   Nos dois casos: + 3 min por parada (espera; a rota do app já passa
--   pelas paradas, mas a espera não está na duração da rota) e a taxa
--   por parada continua igual.
--
-- Quem ganha o quê:
--   estimate_fares_stops (5 args, app antigo): medição sem rota +
--     faixas. App antigo já paga menos na longa, mas SEM teto de
--     dinâmica (estimate_fares_v3/request_ride_v3 não mudam nisso;
--     estimativa e cobrança do app antigo seguem consistentes entre si).
--   estimate_fares_stops (7 args, nova): idem, com rota do app.
--   estimate_fares_v4 / request_ride_v4 (novas): rota + faixas +
--     teto de dinâmica na longa. O app novo deve usar as duas juntas
--     (estimar na v4 e pedir na v3 cobraria dinâmica sem teto).
--   estimate_fare (reserva, só Carro): NÃO tocada — segue fórmula
--     antiga sem faixas; só aparece se a estimativa principal falhar.
--
-- request_ride_v4 é clone da definição VIVA de request_ride_v3
-- (preserva 'card' do Velo 39, dinâmica/auditoria do Velo 48 e
-- expiração do Velo 53) com 3 patches e travas: se qualquer âncora
-- faltar no corpo vivo, aborta tudo. Rodar de novo re-clona da v3
-- viva (não da v4), então é idempotente.

begin;

-- ------------------------------------------------------------------
-- 1) Parâmetros da tarifa longa em fare_settings (defaults = cenário C)
-- ------------------------------------------------------------------
alter table public.fare_settings
  add column if not exists long_distance_km numeric not null default 100
    constraint fare_settings_long_distance_km_check
    check (long_distance_km > 0 and long_distance_km <= 1000);
alter table public.fare_settings
  add column if not exists long_per_km_cents integer not null default 150
    constraint fare_settings_long_per_km_cents_check
    check (long_per_km_cents between 0 and 10000);
alter table public.fare_settings
  add column if not exists long_duration_min integer not null default 90
    constraint fare_settings_long_duration_min_check
    check (long_duration_min between 1 and 1440);
alter table public.fare_settings
  add column if not exists long_per_min_cents integer not null default 20
    constraint fare_settings_long_per_min_cents_check
    check (long_per_min_cents between 0 and 10000);
alter table public.fare_settings
  add column if not exists long_dynamic_km numeric not null default 50
    constraint fare_settings_long_dynamic_km_check
    check (long_dynamic_km >= 0 and long_dynamic_km <= 1000);
alter table public.fare_settings
  add column if not exists long_dynamic_cap numeric not null default 1.15
    constraint fare_settings_long_dynamic_cap_check
    check (long_dynamic_cap between 1 and 1.8);

-- ------------------------------------------------------------------
-- 2) Preço bruto com faixas (antes de multiplicador da categoria e
--    dos mínimos). Parâmetros escalares de propósito.
--    Dentro das faixas (km <= long_km e min <= long_min) o resultado
--    é idêntico à fórmula antiga:
--      base + round(km x per_km) + min x per_min + paradas x taxa.
-- ------------------------------------------------------------------
create or replace function public.fare_long_raw_cents(
  p_base_cents integer,
  p_per_km_cents integer,
  p_per_min_cents integer,
  p_stop_fee_cents integer,
  p_km numeric,
  p_minutes integer,
  p_stops_count integer,
  p_long_km numeric,
  p_long_per_km_cents integer,
  p_long_min integer,
  p_long_per_min_cents integer)
returns integer
language sql immutable set search_path = ''
as $$
  select p_base_cents
       + round(least(p_km, p_long_km) * p_per_km_cents
               + greatest(p_km - p_long_km, 0) * p_long_per_km_cents)::integer
       + round(least(p_minutes, p_long_min) * p_per_min_cents
               + greatest(p_minutes - p_long_min, 0) * p_long_per_min_cents)::integer
       + p_stops_count * p_stop_fee_cents;
$$;
revoke all on function public.fare_long_raw_cents(
  integer, integer, integer, integer, numeric, integer, integer,
  numeric, integer, integer, integer) from public, anon, authenticated;

-- ------------------------------------------------------------------
-- 3) Medição km/min (ver cabeçalho). p_route_km/p_route_minutes são a
--    rota real calculada no app (podem vir nulos: app antigo ou rota
--    indisponível) e só são aceitos se plausíveis contra a reta.
-- ------------------------------------------------------------------
create or replace function public.fare_measure_km_min(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb,
  p_route_km   numeric,
  p_route_minutes numeric)
returns table (km numeric, minutes integer)
language plpgsql immutable set search_path = ''
as $$
declare
  v_stops jsonb := public.clean_stops(p_stops);
  v_n integer;
  v_lat double precision := p_origin_lat;
  v_lng double precision := p_origin_lng;
  v_reta double precision := 0;
  s jsonb;
  v_km numeric;
  v_min integer;
begin
  v_n := jsonb_array_length(v_stops);
  for s in select * from jsonb_array_elements(v_stops) loop
    v_reta := v_reta + public.haversine_km(
      v_lat, v_lng,
      (s ->> 'lat')::double precision, (s ->> 'lng')::double precision);
    v_lat := (s ->> 'lat')::double precision;
    v_lng := (s ->> 'lng')::double precision;
  end loop;
  v_reta := v_reta + public.haversine_km(v_lat, v_lng, p_dest_lat, p_dest_lng);

  if v_reta <= 30 then
    -- Urbano: legado exato, rota enviada é ignorada de propósito.
    v_km := round((v_reta * 1.3)::numeric, 2);
    v_min := greatest(1, ceil(v_km / 25.0 * 60))::integer;
  else
    if p_route_km is not null and p_route_km > 0
       and p_route_km between (v_reta * 0.98)::numeric
                          and (v_reta * 1.6)::numeric then
      v_km := round(p_route_km, 2);
    else
      v_km := round((v_reta * 1.15)::numeric, 2);
    end if;

    if p_route_minutes is not null and p_route_minutes > 0
       and (v_km / (p_route_minutes / 60.0)) between 5 and 120 then
      v_min := ceil(p_route_minutes)::integer;
    else
      v_min := ceil(least(v_km, 30) / 25.0 * 60
                    + greatest(v_km - 30, 0) / 65.0 * 60)::integer;
    end if;
  end if;

  return query select v_km, v_min + 3 * v_n;
end;
$$;
revoke all on function public.fare_measure_km_min(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) from public, anon, authenticated;

-- ------------------------------------------------------------------
-- 4) Núcleo da estimativa base (sem dinâmica) + as duas públicas.
--    Mesmas colunas de sempre; drivers_nearby/eta vêm de
--    estimate_fares como hoje.
-- ------------------------------------------------------------------
create or replace function public.estimate_fares_core(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb,
  p_route_km   numeric,
  p_route_minutes numeric)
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
  if not found then raise exception 'fare_settings (id=1) não encontrada'; end if;
  v_n := jsonb_array_length(v_stops);

  select m.km, m.minutes into v_km, v_min
    from public.fare_measure_km_min(
      p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng,
      v_stops, p_route_km, p_route_minutes) m;

  v_raw := public.fare_long_raw_cents(
    s.base_fare_cents, s.per_km_cents, s.per_min_cents,
    coalesce(s.stop_fee_cents, 200),
    v_km, v_min, v_n,
    s.long_distance_km, s.long_per_km_cents,
    s.long_duration_min, s.long_per_min_cents);

  return query
  select e.category, e.name, e.description, e.active,
         greatest(c.min_fare_cents, s.min_fare_cents,
                  round(v_raw * c.multiplier)::integer),
         v_km, v_min, e.drivers_nearby, e.eta_minutes
    from public.estimate_fares(p_origin_lat, p_origin_lng,
                               p_dest_lat, p_dest_lng) e
    join public.ride_categories c on c.code = e.category;
end;
$$;
-- Núcleo é só interno: as públicas abaixo são security definer e
-- chamam como dono, então authenticated não precisa (nem deve) ter.
revoke all on function public.estimate_fares_core(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) from public, anon, authenticated;

-- Assinatura antiga (app atual): sem rota, mas já com faixas.
-- DROP antes do CREATE: a definição VIVA de estimate_fares_stops(5)
-- diverge do retorno registrado no repo (Velo 23: as 9 colunas
-- abaixo) — redefinição não registrada mudou o tipo de retorno e o
-- CREATE OR REPLACE aborta com 42P13 (visto na aplicação de
-- 16/12/2026; nada foi aplicado). Quem chama (estimate_fares_v3,
-- plpgsql) usa só colunas nomeadas destas 9, então recriar com o
-- retorno do repo na mesma transação não quebra chamadores; sem
-- CASCADE: se existir dependente duro desconhecido, o DROP falha e
-- a transação inteira aborta sem mudar nada. Grants reaplicados logo
-- abaixo. Idempotente: rodar de novo dropa e recria igual.
drop function if exists public.estimate_fares_stops(
  double precision, double precision, double precision, double precision,
  jsonb);
create or replace function public.estimate_fares_stops(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer)
language sql stable security definer set search_path = ''
as $$
  select * from public.estimate_fares_core(
    p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, p_stops,
    null::numeric, null::numeric);
$$;
revoke all on function public.estimate_fares_stops(
  double precision, double precision, double precision, double precision,
  jsonb) from public, anon;
grant execute on function public.estimate_fares_stops(
  double precision, double precision, double precision, double precision,
  jsonb) to authenticated;

-- Sobrecarga nova com a rota do app. SEM defaults nos parâmetros de
-- rota de propósito: com default, a chamada antiga de 5 args ficaria
-- ambígua entre as duas sobrecargas.
create or replace function public.estimate_fares_stops(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb,
  p_route_km   numeric,
  p_route_minutes numeric)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer)
language sql stable security definer set search_path = ''
as $$
  select * from public.estimate_fares_core(
    p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, p_stops,
    p_route_km, p_route_minutes);
$$;
revoke all on function public.estimate_fares_stops(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) from public, anon;
grant execute on function public.estimate_fares_stops(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) to authenticated;

-- ------------------------------------------------------------------
-- 5) Estimativa do app novo: igual à v3 (demand_pings + dinâmica por
--    regras sobre a base), com rota e teto de dinâmica na longa,
--    aplicado por linha conforme a distância medida.
-- ------------------------------------------------------------------
create or replace function public.estimate_fares_v4(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb,
  p_route_km   numeric default null,
  p_route_minutes numeric default null)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer, surge_cents integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mult numeric;
  v_long_km numeric;
  v_cap numeric;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if not exists (select 1 from public.demand_pings
                  where user_id = v_uid
                    and created_at > now() - interval '2 minutes') then
    insert into public.demand_pings (user_id, lat, lng)
    values (v_uid, p_origin_lat, p_origin_lng);
  end if;
  select long_dynamic_km, long_dynamic_cap into v_long_km, v_cap
    from public.fare_settings where id = 1;
  if not found then raise exception 'fare_settings (id=1) não encontrada'; end if;
  v_mult := coalesce(
    (public.dynamic_rules_multiplier(p_origin_lat, p_origin_lng)
       ->> 'multiplier')::numeric, 1.0);
  return query
  select x.category, x.name, x.description, x.active,
         round(x.fare_cents * x.mult_eff)::integer,
         x.distance_km, x.est_minutes, x.drivers_nearby, x.eta_minutes,
         round(x.fare_cents * x.mult_eff)::integer - x.fare_cents
    from (
      select e.*,
             least(v_mult,
                   case when e.distance_km > v_long_km
                        then v_cap else 999 end) as mult_eff
        from public.estimate_fares_stops(
               p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng,
               p_stops, p_route_km, p_route_minutes) e
    ) x;
end;
$$;
revoke all on function public.estimate_fares_v4(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) from public, anon;
grant execute on function public.estimate_fares_v4(
  double precision, double precision, double precision, double precision,
  jsonb, numeric, numeric) to authenticated;

-- ------------------------------------------------------------------
-- 6) request_ride_v4: clone da v3 viva + rota + teto de dinâmica.
--    Travas: função ausente, pré-condições (Velo 39/48/53) ausentes
--    ou âncora de patch ausente/duplicada abortam a transação toda.
--    O multiplicador gravado na auditoria (dynamic_multiplier) é o
--    já limitado pelo teto; dynamic_reasons segue o das regras.
-- ------------------------------------------------------------------
do $do$
declare
  d text;
  v_anchor text;
  v_n integer;
begin
  if to_regprocedure(
       'public.request_ride_v3(double precision,double precision,text,'
       || 'double precision,double precision,text,text,text,jsonb)') is null then
    raise exception 'Velo 54: request_ride_v3 não encontrada — conferir o banco vivo antes de aplicar';
  end if;
  d := pg_get_functiondef(
    'public.request_ride_v3(double precision,double precision,text,double precision,double precision,text,text,text,jsonb)'::regprocedure);

  -- Pré-condições do estado vivo conhecido (não clonar função velha).
  if position('''card''' in d) = 0 then
    raise exception 'Velo 54: request_ride_v3 sem pagamento ''card'' (Velo 39) — conferir pg_get_functiondef';
  end if;
  if position('expire_stale_rides' in d) = 0 then
    raise exception 'Velo 54: request_ride_v3 sem expire_stale_rides (Velo 53) — aplicar o Velo 53 antes';
  end if;

  -- Patch A: renomear a função (só o CREATE; chamadas internas, se
  -- existissem, continuariam apontando para a v3 de propósito).
  if d !~* 'create or replace function public\.request_ride_v3\(' then
    raise exception 'Velo 54: cabeçalho CREATE de request_ride_v3 não achado — conferir pg_get_functiondef';
  end if;
  d := regexp_replace(d,
    'create or replace function public\.request_ride_v3\(',
    'create or replace function public.request_ride_v4(', 1, 1, 'i');

  -- Patch B: parâmetros da rota ao fim da assinatura.
  if d !~* 'p_stops[[:space:]]+jsonb[[:space:]]+DEFAULT[[:space:]]+''\[\]''::jsonb[[:space:]]*\)' then
    raise exception 'Velo 54: fim da assinatura (p_stops jsonb DEFAULT ''[]''::jsonb) não achado — conferir pg_get_functiondef';
  end if;
  d := regexp_replace(d,
    'p_stops[[:space:]]+jsonb[[:space:]]+DEFAULT[[:space:]]+''\[\]''::jsonb[[:space:]]*\)',
    'p_stops jsonb DEFAULT ''[]''::jsonb, p_route_km numeric DEFAULT NULL, p_route_minutes numeric DEFAULT NULL)',
    1, 1, 'i');

  -- Patch C: estimativa com rota (âncora exata, uma única vez).
  v_anchor := 'estimate_fares_stops(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, v_stops)';
  v_n := (length(d) - length(replace(d, v_anchor, ''))) / length(v_anchor);
  if v_n <> 1 then
    raise exception 'Velo 54: chamada estimate_fares_stops(...) achada % vez(es), esperado 1 — conferir pg_get_functiondef', v_n;
  end if;
  d := replace(d, v_anchor,
    'estimate_fares_stops(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, v_stops, p_route_km, p_route_minutes)');

  -- Patch D: teto de dinâmica na longa sobre a declaração do Velo 48
  -- (e.distance_km e s já estão em escopo nesse ponto do corpo).
  v_anchor := 'v_mult numeric := coalesce((v_dyn->>''multiplier'')::numeric, 1.0);';
  v_n := (length(d) - length(replace(d, v_anchor, ''))) / length(v_anchor);
  if v_n <> 1 then
    raise exception 'Velo 54: declaração do v_mult (Velo 48) achada % vez(es), esperado 1 — conferir pg_get_functiondef', v_n;
  end if;
  d := replace(d, v_anchor,
    'v_mult numeric := least(coalesce((v_dyn->>''multiplier'')::numeric, 1.0), '
    || 'case when e.distance_km > s.long_dynamic_km then s.long_dynamic_cap else 999 end); -- Velo 54: teto na longa');

  execute d;
end
$do$;
revoke all on function public.request_ride_v4(
  double precision, double precision, text,
  double precision, double precision, text, text, text, jsonb,
  numeric, numeric) from public, anon;
grant execute on function public.request_ride_v4(
  double precision, double precision, text,
  double precision, double precision, text, text, text, jsonb,
  numeric, numeric) to authenticated;

-- ------------------------------------------------------------------
-- 7) Painel: salvar parâmetros da tarifa longa.
--    p = {"long_distance_km":100,"long_per_km_cents":150,
--         "long_duration_min":90,"long_per_min_cents":20,
--         "long_dynamic_km":50,"long_dynamic_cap":1.15}
--    Campo ausente mantém o valor atual. Retorna os valores salvos.
-- ------------------------------------------------------------------
create or replace function public.admin_set_long_fare(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fare_settings;
  v_long_km numeric;
  v_long_per_km integer;
  v_long_min integer;
  v_long_per_min integer;
  v_dyn_km numeric;
  v_cap numeric;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p is null or jsonb_typeof(p) <> 'object' then
    raise exception 'Parâmetros inválidos';
  end if;
  select * into s from public.fare_settings where id = 1;
  if not found then raise exception 'fare_settings (id=1) não encontrada'; end if;

  v_long_km      := coalesce((p ->> 'long_distance_km')::numeric,  s.long_distance_km);
  v_long_per_km  := coalesce((p ->> 'long_per_km_cents')::integer, s.long_per_km_cents);
  v_long_min     := coalesce((p ->> 'long_duration_min')::integer, s.long_duration_min);
  v_long_per_min := coalesce((p ->> 'long_per_min_cents')::integer, s.long_per_min_cents);
  v_dyn_km       := coalesce((p ->> 'long_dynamic_km')::numeric,   s.long_dynamic_km);
  v_cap          := coalesce((p ->> 'long_dynamic_cap')::numeric,  s.long_dynamic_cap);

  if v_long_km <= 0 or v_long_km > 1000 then
    raise exception 'long_distance_km fora da faixa (0 a 1000)';
  end if;
  if v_long_per_km not between 0 and 10000 then
    raise exception 'long_per_km_cents fora da faixa (0 a 10000)';
  end if;
  if v_long_min not between 1 and 1440 then
    raise exception 'long_duration_min fora da faixa (1 a 1440)';
  end if;
  if v_long_per_min not between 0 and 10000 then
    raise exception 'long_per_min_cents fora da faixa (0 a 10000)';
  end if;
  if v_dyn_km < 0 or v_dyn_km > 1000 then
    raise exception 'long_dynamic_km fora da faixa (0 a 1000)';
  end if;
  if v_cap not between 1 and 1.8 then
    raise exception 'long_dynamic_cap fora da faixa (1,00 a 1,80)';
  end if;

  update public.fare_settings
     set long_distance_km = v_long_km,
         long_per_km_cents = v_long_per_km,
         long_duration_min = v_long_min,
         long_per_min_cents = v_long_per_min,
         long_dynamic_km = v_dyn_km,
         long_dynamic_cap = v_cap
   where id = 1;

  return jsonb_build_object(
    'long_distance_km', v_long_km,
    'long_per_km_cents', v_long_per_km,
    'long_duration_min', v_long_min,
    'long_per_min_cents', v_long_per_min,
    'long_dynamic_km', v_dyn_km,
    'long_dynamic_cap', v_cap);
end;
$$;
revoke all on function public.admin_set_long_fare(jsonb) from public, anon;
grant execute on function public.admin_set_long_fare(jsonb) to authenticated;

commit;

-- ==================================================================
-- Conferências depois de aplicar (só leitura; descomentar p/ rodar).
-- Esperados abaixo valem com os defaults do cenário C e a tabela
-- atual (base 400, per_km 160, per_min 25); se o painel mudar os
-- valores, os resultados mudam junto — é o comportamento certo.
-- ==================================================================

-- Parâmetros salvos:
-- select long_distance_km, long_per_km_cents, long_duration_min,
--        long_per_min_cents, long_dynamic_km, long_dynamic_cap
--   from public.fare_settings where id = 1;
-- Esperado: 100 | 150 | 90 | 20 | 50 | 1.15

-- Simulação longa 268,1 km / 241 min, sem paradas, sem dinâmica:
--   bruto = 400 + round(100x160 + 168,1x150) + round(90x25 + 151x20)
--         = 400 + 41215 + 5270 = 46885 (Carro, multiplicador 1,00)
-- select raw as carro_100,
--        round(raw * 1.25)::integer as conforto_125,
--        round(raw * 0.70)::integer as moto_070,
--        round(raw * 0.65)::integer as entrega_moto_065
--   from (
--     select public.fare_long_raw_cents(
--              s.base_fare_cents, s.per_km_cents, s.per_min_cents,
--              coalesce(s.stop_fee_cents, 200),
--              268.1, 241, 0,
--              s.long_distance_km, s.long_per_km_cents,
--              s.long_duration_min, s.long_per_min_cents) as raw
--       from public.fare_settings s where s.id = 1
--   ) t;
-- Esperado: 46885 | 58606 | 32820 | 30475
-- (multiplicadores literais da simulação; os reais vêm de
--  ride_categories.multiplier e os mínimos da categoria/settings
--  continuam valendo por cima, como hoje.)

-- Simulação urbana 4,65 km / 12 min (dentro das faixas = fórmula
-- antiga): 400 + round(4,65x160) + 12x25 = 400 + 744 + 300 = 1444
-- select public.fare_long_raw_cents(
--          s.base_fare_cents, s.per_km_cents, s.per_min_cents,
--          coalesce(s.stop_fee_cents, 200),
--          4.65, 12, 0,
--          s.long_distance_km, s.long_per_km_cents,
--          s.long_duration_min, s.long_per_min_cents) as urbana_carro
--   from public.fare_settings s where s.id = 1;
-- Esperado: 1444

-- Chuva (+30% = 1,30x) na longa acima, com teto 1,15x:
-- select round(46885 * least(1.30, s.long_dynamic_cap))::integer
--          as carro_longa_chuva_com_teto
--   from public.fare_settings s where s.id = 1;
-- Esperado: 53918  (sem teto seria round(46885 x 1,30) = 60951)

-- Funções novas existem com as assinaturas certas:
-- select p.oid::regprocedure
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public'
--    and p.proname in ('fare_long_raw_cents', 'fare_measure_km_min',
--                      'estimate_fares_core', 'estimate_fares_stops',
--                      'estimate_fares_v4', 'request_ride_v4',
--                      'admin_set_long_fare')
--  order by 1;
-- Esperado: 8 linhas (estimate_fares_stops aparece 2x: 5 e 7 args).
