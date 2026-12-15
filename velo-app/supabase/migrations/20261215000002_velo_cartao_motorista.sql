-- Velo 39 - Cartão na maquininha e mais dados do motorista para o passageiro
-- Pode rodar mais de uma vez. Só acrescenta: não apaga dados.
--
-- 1) Nova forma de pagamento: cartão (crédito ou débito) na maquininha do
--    motorista. Funciona como dinheiro e Pix: o motorista recebe direto e a
--    comissão entra no acerto semanal. Só vai para motorista que marcou
--    "Tenho maquininha" nas Preferências de chamadas (começa desligado).
-- 2) O passageiro vê mais do motorista: nº de corridas, nº de avaliações,
--    ano do carro e desde quando está na VELO.
-- 3) Correção: "Passageiro não pagou" numa corrida paga em parte com Velo Coin
--    cobrava a corrida inteira; agora cobra só a parte que faltou pagar.

-- ==================================================================
-- 1) Cartão na maquininha
-- ==================================================================
alter table public.rides drop constraint if exists rides_payment_method_check;
alter table public.rides add constraint rides_payment_method_check
  check (payment_method in ('cash', 'pix', 'card'));

alter table public.drivers add column if not exists pref_accept_card boolean not null default false;

-- pedir corrida aceita 'card' (ajusta as funções atuais no lugar, sem perder o resto)
do $do$
declare
  f text;
  d text;
begin
  for f in
    select p.oid::regprocedure::text
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('request_ride', 'request_ride_v2', 'request_ride_v3')
  loop
    d := pg_get_functiondef(f::regprocedure);
    if position('''card''' in d) = 0 and position('not in (''cash'', ''pix'')' in d) > 0 then
      d := replace(d, 'not in (''cash'', ''pix'')', 'not in (''cash'', ''pix'', ''card'')');
      execute d;
    end if;
  end loop;
end
$do$;

-- "Passageiro não pagou" vale também para cartão (maquininha recusou e ele não pagou)
-- e, com Velo Coin, cobra só a parte que faltou.
do $do$
declare d text;
begin
  if to_regprocedure('public.report_unpaid(uuid)') is null then return; end if;
  d := pg_get_functiondef('public.report_unpaid(uuid)'::regprocedure);
  if position('''card''' in d) = 0 then
    d := replace(d, 'if r.payment_method not in (''cash'', ''pix'') then raise exception ''Esta corrida não foi em dinheiro nem Pix''; end if;',
                    'if r.payment_method not in (''cash'', ''pix'', ''card'') then raise exception ''Esta corrida não foi paga direto ao motorista''; end if;');
  end if;
  if position('coin_used_cents' in d) = 0 then
    d := replace(d, 'r.fare_cents', '(r.fare_cents - coalesce(r.coin_used_cents, 0))');
  end if;
  execute d;
end
$do$;

-- preferências do motorista com "Tenho maquininha"
create or replace function public.my_ride_prefs()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.drivers;
  fs public.fare_settings;
  v_today date := (now() at time zone 'America/Fortaleza')::date;
begin
  select * into d from public.drivers where id = auth.uid();
  if not found then raise exception 'Apenas motoristas'; end if;
  select * into fs from public.fare_settings where id = 1;
  return jsonb_build_object(
    'allowed', (select coalesce(jsonb_agg(jsonb_build_object('code', c.code, 'name', c.name) order by c.sort), '[]'::jsonb)
                  from public.ride_categories c where c.code = any (d.categories) and c.active),
    'categories', to_jsonb(coalesce(d.pref_categories, d.categories)),
    'accept_cash', d.pref_accept_cash,
    'accept_card', d.pref_accept_card,
    'destination', case when d.dest_until > now() then
                     jsonb_build_object('lat', d.dest_lat, 'lng', d.dest_lng, 'address', d.dest_address, 'until', d.dest_until)
                   end,
    'dest_left_today', greatest(fs.dest_daily_limit - case when d.dest_day = v_today then d.dest_uses else 0 end, 0),
    'dest_daily_limit', fs.dest_daily_limit
  );
end;
$$;

create or replace function public.set_ride_prefs_v2(p_categories text[], p_accept_cash boolean, p_accept_card boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform public.set_ride_prefs(p_categories, p_accept_cash);
  update public.drivers set pref_accept_card = coalesce(p_accept_card, false) where id = auth.uid();
end;
$$;

-- ofertas: corrida em cartão só para quem tem maquininha
create or replace function public.list_open_rides_v6()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz,
  category text, category_name text, commission_cents integer, giroback_estimate_cents integer,
  surge_cents integer, stops jsonb,
  passenger_rating numeric, passenger_rides integer, per_km_cents integer, on_my_way boolean,
  coin_used_cents integer)
language sql stable security definer set search_path = ''
as $$
  select v.*, coalesce(r.coin_used_cents, 0)
    from public.list_open_rides_v5() v
    join public.rides r on r.id = v.id
   where v.payment_method <> 'card'
      or exists (select 1 from public.drivers d where d.id = auth.uid() and d.pref_accept_card)
   order by v.pickup_km asc;
$$;

-- aviso "Nova corrida" no celular também respeita a maquininha
do $do$
declare d text;
begin
  if to_regprocedure('public.notify_ride_change()') is null then return; end if;
  d := pg_get_functiondef('public.notify_ride_change()'::regprocedure);
  if position('pref_accept_card' in d) = 0 and position('(d.pref_accept_cash or new.payment_method <> ''cash'')' in d) > 0 then
    d := replace(d, '(d.pref_accept_cash or new.payment_method <> ''cash'')',
      '(d.pref_accept_cash or new.payment_method <> ''cash'') and (d.pref_accept_card or new.payment_method <> ''card'')');
    execute d;
  end if;
end
$do$;

-- passageiro: há motorista com maquininha por perto? (mesmo critério do nearby_drivers)
create or replace function public.card_drivers_nearby(p_lat double precision, p_lng double precision)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then raise exception 'Coordenadas inválidas'; end if;
  return (
    select count(*)::int
      from public.drivers d
     where d.status = 'approved' and d.is_online and d.pref_accept_card and d.lat is not null
       and d.id <> auth.uid()
       and d.location_updated_at > now() - interval '5 minutes'
       and public.haversine_km(d.lat, d.lng, p_lat, p_lng) <= 5
       and not exists (select 1 from public.rides r
                        where r.driver_id = d.id and r.status in ('accepted', 'arriving', 'in_progress')));
end;
$$;

-- ==================================================================
-- 2) Corrida ativa com mais dados do motorista (Velo 37 + rides, avaliações, ano, desde)
-- ==================================================================
create or replace function public.get_active_ride()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v jsonb;
  v_is_passenger boolean;
begin
  select * into r from public.rides
   where (passenger_id = v_uid or driver_id = v_uid)
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
   order by created_at desc limit 1;
  if not found then return null; end if;
  v_is_passenger := (r.passenger_id = v_uid);

  -- o código e as tentativas nunca saem daqui para o motorista
  v := to_jsonb(r) - 'verification_code' - 'code_attempts' - 'code_last_attempt_at';
  if v_is_passenger and r.status in ('accepted', 'arriving') then
    v := v || jsonb_build_object('verification_code', r.verification_code);
  end if;

  if r.driver_id is not null then
    v := v || jsonb_build_object('driver', (
      select jsonb_build_object(
        'name', p.full_name,
        'phone', case when v_is_passenger then public.mask_phone(p.phone) else p.phone end,
        'phone_masked', v_is_passenger,
        'photo_path', p.photo_path,
        'lat', d.lat, 'lng', d.lng, 'rating', d.rating_avg,
        'rating_count', d.rating_count,
        'rides', (select count(*)::int from public.rides x
                   where x.driver_id = d.id and x.status = 'completed' and not x.is_test),
        'since', d.created_at,
        'vehicle', (select jsonb_build_object('plate', ve.plate, 'model', ve.model, 'color', ve.color, 'year', ve.year)
                      from public.vehicles ve where ve.driver_id = d.id),
        'pix', case when r.payment_method = 'pix' and d.pix_key is not null
                    then jsonb_build_object('type', d.pix_key_type, 'key', d.pix_key, 'name', d.pix_name)
               end)
      from public.drivers d join public.profiles p on p.id = d.id
      where d.id = r.driver_id));
  end if;
  v := v || jsonb_build_object('passenger', (
    select jsonb_build_object('name', p.full_name, 'phone', p.phone, 'photo_path', p.photo_path,
                              'rating', p.rating_avg, 'rating_count', p.rating_count)
      from public.profiles p where p.id = r.passenger_id));
  return v;
end;
$$;

-- ==================================================================
-- Permissões
-- ==================================================================
revoke execute on function public.set_ride_prefs_v2(text[], boolean, boolean) from public, anon;
revoke execute on function public.card_drivers_nearby(double precision, double precision) from public, anon;
revoke execute on function public.list_open_rides_v6() from public, anon;
grant execute on function public.set_ride_prefs_v2(text[], boolean, boolean) to authenticated;
grant execute on function public.card_drivers_nearby(double precision, double precision) to authenticated;
grant execute on function public.list_open_rides_v6() to authenticated;
