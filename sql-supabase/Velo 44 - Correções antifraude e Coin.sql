-- Velo 44 - Correções antifraude e Coin (auditoria de bugs graves, 16/12/2026)
-- Pode rodar mais de uma vez. Não apaga dados: só substitui funções e
-- libera Coin que estava retido indevidamente (ver item 2).
-- Pré-requisito: Velo 42 aplicado (fraud_settings/fraud_flags/coin_held_cents).
-- Rodar ANTES ou DEPOIS do OTA das correções: o app novo não depende deste
-- SQL e o app antigo não quebra com ele. Recomendado: SQL primeiro, porque
-- A1/A2/A10 são do servidor e valem para todos os aparelhos na hora.
--
-- O que corrige:
-- A1) Flag inicio_longe/fim_longe NÃO retém mais o crédito do motorista no
--     acerto (era o prometido no Velo 42) e só é gerada com GPS fresco
--     (location_updated_at de até 5 min). Coin já retido só por essas flags
--     é pago ao passageiro e o crédito volta ao acerto.
-- A2) Cooldown: a flag cancelamentos_serie passa a ser gravada no
--     cancelamento (transação que confirma), não no pedido bloqueado
--     (rollback apagava). A mensagem de espera passa a ser o tempo real
--     até a janela liberar, nos dois limites (pedidos e cancelamentos).
-- A10) get_active_ride não devolve mais passenger_device_id,
--     driver_device_id nem coin_held_cents para a outra ponta.
-- Extra seguro: revisão antifraude ganha trava de estado (só decide flag
-- aberta; confirmar/liberar não se desfazem um ao outro) e liberar chama
-- apply_recovery como o pagamento normal.

-- ==================================================================
-- 1) Início/fim longe: só com GPS fresco (A1)
-- ==================================================================
create or replace function public.guard_ride_start()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  d public.drivers;
  s public.fraud_settings;
  v_km double precision;
begin
  if new.status <> 'in_progress' or old.status = 'in_progress' then return new; end if;
  select * into d from public.drivers where id = new.driver_id;
  if d.lat is null or d.lng is null then return new; end if;
  -- GPS velho não prova nada: sem posição fresca, não mede nem sinaliza
  if d.location_updated_at is null
     or d.location_updated_at < now() - interval '5 minutes' then
    return new;
  end if;
  v_km := public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng);
  new.start_distance_km := round(v_km::numeric, 3);
  select * into s from public.fraud_settings where id = 1;
  if not coalesce(new.is_test, false) and v_km > coalesce(s.start_max_km, 1.5) then
    perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'inicio_longe',
      jsonb_build_object('distancia_km', round(v_km::numeric, 2),
                         'gps_idade_s', round(extract(epoch from (now() - d.location_updated_at)))::integer));
  end if;
  return new;
end;
$$;
revoke all on function public.guard_ride_start() from public, anon, authenticated;

-- give_velo_cash: igual ao Velo 42, exceto fim_longe só com GPS fresco.
create or replace function public.give_velo_cash()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fraud_settings;
  v_pct numeric;
  v_amt integer;
  v_bal integer;
  v_hold boolean := false;
  v_pair_rides integer;
  v_pair_coin integer;
  v_min_km numeric;
  d public.drivers;
  v_end_km double precision;
begin
  if new.status <> 'completed' or old.status = 'completed' then return new; end if;
  select velo_cash_pct into v_pct from public.fare_settings where id = 1;
  v_amt := floor(new.fare_cents * coalesce(v_pct, 0) / 100)::integer;
  select * into s from public.fraud_settings where id = 1;

  if not coalesce(new.is_test, false) and s is not null and new.driver_id is not null then
    -- fim longe do destino: só sinaliza, e só com GPS fresco (A1)
    select * into d from public.drivers where id = new.driver_id;
    if d.lat is not null and d.lng is not null
       and d.location_updated_at is not null
       and d.location_updated_at >= now() - interval '5 minutes' then
      v_end_km := public.haversine_km(d.lat, d.lng, new.dest_lat, new.dest_lng);
      update public.rides set end_distance_km = round(v_end_km::numeric, 3) where id = new.id;
      if v_end_km > s.end_max_km then
        perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'fim_longe',
          jsonb_build_object('distancia_km', round(v_end_km::numeric, 2),
                             'gps_idade_s', round(extract(epoch from (now() - d.location_updated_at)))::integer));
      end if;
    end if;

    -- mesmo aparelho dos dois lados (aparelho registrado depois do aceite)
    if coalesce(new.passenger_device_id, public.latest_device(new.passenger_id)) is not null
       and coalesce(new.passenger_device_id, public.latest_device(new.passenger_id))
           = coalesce(new.driver_device_id, public.latest_device(new.driver_id)) then
      perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'mesmo_aparelho', '{}'::jsonb);
      v_hold := true;
    end if;

    -- par repetido no dia (conta esta corrida)
    select count(*) into v_pair_rides
      from public.rides
     where passenger_id = new.passenger_id and driver_id = new.driver_id
       and status = 'completed' and not coalesce(is_test, false)
       and completed_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza';
    if v_pair_rides > s.pair_rides_day_max then
      perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'par_repetido',
        jsonb_build_object('corridas_par_hoje', v_pair_rides));
      v_hold := true;
    end if;

    -- Coin gerado pelo par hoje (extrato) + o desta corrida
    select coalesce(sum(l.amount_cents), 0) into v_pair_coin
      from public.velo_cash_ledger l
      join public.rides r on r.id = l.ride_id
     where l.kind = 'cashback' and r.passenger_id = new.passenger_id
       and r.driver_id = new.driver_id
       and l.created_at >= date_trunc('day', now() at time zone 'America/Fortaleza') at time zone 'America/Fortaleza';
    if v_pair_coin + v_amt > s.pair_coin_day_max_cents then
      perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'par_coin',
        jsonb_build_object('coin_par_hoje_cents', v_pair_coin + v_amt));
      v_hold := true;
    end if;

    -- deslocamento real: taxímetro x rota, e tempo impossível
    v_min_km := greatest(s.min_displacement_km, new.distance_km * s.min_displacement_ratio);
    if coalesce(new.meter_km, 0) < v_min_km
       or (new.distance_km >= 3 and coalesce(new.trip_minutes, 0) < greatest(2, new.est_minutes * 0.35)) then
      perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'sem_deslocamento',
        jsonb_build_object('meter_km', new.meter_km, 'rota_km', new.distance_km,
                           'minutos', new.trip_minutes, 'estimado_min', new.est_minutes));
      v_hold := true;
    end if;
  end if;

  if v_amt > 0 and v_hold then
    update public.rides set coin_held_cents = v_amt where id = new.id;
  elsif v_amt > 0 then
    v_bal := public.velo_cash_balance(new.passenger_id);
    insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
    values (new.passenger_id, new.id, v_amt, 'cashback', 'Velo Coin da corrida')
    on conflict do nothing;
    if v_bal < 0 then perform public.apply_recovery(new.passenger_id, least(v_amt, -v_bal)); end if;
  end if;
  return new;
end;
$$;
revoke all on function public.give_velo_cash() from public, anon, authenticated;

-- ==================================================================
-- 2) Acerto: só flag que RETÉM segura o crédito (A1)
--    inicio_longe/fim_longe/multi_contas_aparelho/cancelamentos_serie
--    são informativas e não tiram crédito do motorista.
-- ==================================================================
create or replace function public.unpaid_credit(p_driver uuid, p_from timestamptz, p_to timestamptz)
returns integer
language sql stable security definer set search_path = ''
as $$
  select (
    (select coalesce(sum(case when created_at >= p_from and created_at < p_to
                              then covered_cents + waived_commission_cents else 0 end), 0)
          + coalesce(sum(case when recovered_at >= p_from and recovered_at < p_to
                              then recovered_cents else 0 end), 0)
       from public.unpaid_reports
      where driver_id = p_driver and status <> 'rejected')
    + (select coalesce(sum(r.coin_used_cents), 0)
         from public.rides r
        where r.driver_id = p_driver and r.status = 'completed' and not r.is_test
          and not exists (select 1 from public.fraud_flags f
                           where f.ride_id = r.id and f.status in ('open', 'confirmed')
                             and f.kind in ('mesmo_aparelho', 'par_repetido',
                                            'par_coin', 'sem_deslocamento'))
          and (
            (r.completed_at >= p_from and r.completed_at < p_to)
            or exists (select 1 from public.fraud_flags f
                        where f.ride_id = r.id and f.status = 'released'
                          and f.kind in ('mesmo_aparelho', 'par_repetido',
                                         'par_coin', 'sem_deslocamento')
                          and f.reviewed_at >= p_from and f.reviewed_at < p_to
                          and r.completed_at < p_from)
          ))
  )::integer;
$$;
revoke all on function public.unpaid_credit(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- Libera o Coin já retido de corridas cuja ÚNICA sinalização aberta é
-- informativa (inicio_longe/fim_longe): paga o passageiro uma vez
-- (índice único de cashback por corrida protege contra duplicidade),
-- zera o retido e marca as flags como liberadas com nota da correção.
do $$
declare
  r record;
  v_bal integer;
begin
  for r in
    select rd.id, rd.passenger_id, rd.coin_held_cents
      from public.rides rd
     where rd.coin_held_cents > 0
       and exists (select 1 from public.fraud_flags f
                    where f.ride_id = rd.id and f.status = 'open'
                      and f.kind in ('inicio_longe', 'fim_longe'))
       and not exists (select 1 from public.fraud_flags f
                        where f.ride_id = rd.id and f.status in ('open', 'confirmed')
                          and f.kind in ('mesmo_aparelho', 'par_repetido',
                                         'par_coin', 'sem_deslocamento'))
  loop
    v_bal := public.velo_cash_balance(r.passenger_id);
    insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
    values (r.passenger_id, r.id, r.coin_held_cents, 'cashback',
            'Velo Coin da corrida (liberado: início/fim longe não retém)')
    on conflict do nothing;
    if v_bal < 0 then
      perform public.apply_recovery(r.passenger_id, least(r.coin_held_cents, -v_bal));
    end if;
    update public.rides set coin_held_cents = 0 where id = r.id;
    update public.fraud_flags
       set status = 'released', reviewed_at = now(),
           review_note = 'Liberado pelo Velo 44: início/fim longe não retém Coin'
     where ride_id = r.id and status = 'open'
       and kind in ('inicio_longe', 'fim_longe');
  end loop;
end $$;

-- ==================================================================
-- 3) Cooldown com espera real + flag que não some no rollback (A2)
-- ==================================================================
create or replace function public.guard_ride_request()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fraud_settings;
  v_requests integer;
  v_cancels integer;
  v_release timestamptz;
  v_wait integer;
begin
  if coalesce(new.is_test, false) then return new; end if;
  if exists (select 1 from public.profiles where id = new.passenger_id and role = 'admin') then
    return new;
  end if;
  new.passenger_device_id := coalesce(new.passenger_device_id, public.latest_device(new.passenger_id));
  select * into s from public.fraud_settings where id = 1;
  if s is null then return new; end if;

  -- pedidos: libera quando o pedido que estoura o teto sai da janela
  select count(*) into v_requests
    from public.rides
   where passenger_id = new.passenger_id and not coalesce(is_test, false)
     and created_at > now() - make_interval(mins => s.requests_window_min);
  if v_requests >= s.requests_max then
    select created_at + make_interval(mins => s.requests_window_min)
      into v_release
      from public.rides
     where passenger_id = new.passenger_id and not coalesce(is_test, false)
       and created_at > now() - make_interval(mins => s.requests_window_min)
     order by created_at asc
     offset greatest(v_requests - s.requests_max, 0)
     limit 1;
    v_wait := greatest(1, ceil(extract(epoch from (v_release - now())) / 60))::integer;
    raise exception 'AGUARDE: você fez vários pedidos em pouco tempo. Tente de novo em % min.', v_wait;
  end if;

  -- cancelamentos: idem, pela janela de cancelamentos (antes a mensagem
  -- dizia cooldown_min mas o bloqueio durava a janela inteira)
  select count(*) into v_cancels
    from public.rides
   where passenger_id = new.passenger_id and not coalesce(is_test, false)
     and status = 'cancelled' and cancelled_by = new.passenger_id
     and cancelled_at > now() - make_interval(mins => s.cancels_window_min);
  if v_cancels >= s.cancels_max then
    select cancelled_at + make_interval(mins => s.cancels_window_min)
      into v_release
      from public.rides
     where passenger_id = new.passenger_id and not coalesce(is_test, false)
       and status = 'cancelled' and cancelled_by = new.passenger_id
       and cancelled_at > now() - make_interval(mins => s.cancels_window_min)
     order by cancelled_at asc
     offset greatest(v_cancels - s.cancels_max, 0)
     limit 1;
    v_wait := greatest(1, ceil(extract(epoch from (v_release - now())) / 60))::integer;
    raise exception 'AGUARDE: vários pedidos foram cancelados em pouco tempo. Tente de novo em % min.', v_wait;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_ride_request() from public, anon, authenticated;

-- A flag do episódio é gravada AQUI, no cancelamento que confirma a
-- transação — nunca no pedido bloqueado, cujo rollback a apagava.
create or replace function public.flag_cancel_series()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fraud_settings;
  v_cancels integer;
begin
  if new.status <> 'cancelled' or old.status = 'cancelled' then return new; end if;
  if coalesce(new.is_test, false) or new.cancelled_by is distinct from new.passenger_id then
    return new;
  end if;
  select * into s from public.fraud_settings where id = 1;
  if s is null then return new; end if;
  select count(*) into v_cancels
    from public.rides
   where passenger_id = new.passenger_id and not coalesce(is_test, false)
     and status = 'cancelled' and cancelled_by = new.passenger_id
     and cancelled_at > now() - make_interval(mins => s.cancels_window_min);
  -- este cancelamento ainda não entrou na conta (trigger BEFORE): +1
  if v_cancels + 1 >= s.cancels_max
     and not exists (select 1 from public.fraud_flags
                      where kind = 'cancelamentos_serie' and status = 'open'
                        and passenger_id = new.passenger_id
                        and created_at > now() - make_interval(mins => s.cancels_window_min)) then
    insert into public.fraud_flags (passenger_id, kind, detail)
    values (new.passenger_id, 'cancelamentos_serie',
            jsonb_build_object('cancelamentos', v_cancels + 1,
                               'janela_min', s.cancels_window_min));
  end if;
  return new;
exception when others then
  return new; -- sinalizar nunca pode quebrar o cancelamento
end;
$$;
revoke all on function public.flag_cancel_series() from public, anon, authenticated;
drop trigger if exists before_ride_cancel_flag on public.rides;
create trigger before_ride_cancel_flag before update of status on public.rides
for each row execute function public.flag_cancel_series();

-- ==================================================================
-- 4) get_active_ride sem vazar aparelho/Coin retido (A10)
--    Base: versão do Velo 39 (cartão na maquininha) que está no repo.
--    ANTES de rodar, confira no Supabase se a função viva é essa:
--    select pg_get_functiondef('public.get_active_ride()'::regprocedure);
--    Se a viva tiver algo a mais, acrescente a remoção das 3 chaves nela
--    em vez de substituir: v := v - 'passenger_device_id'
--                              - 'driver_device_id' - 'coin_held_cents';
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

  -- o código, as tentativas, os aparelhos e o Coin retido nunca saem
  -- daqui para a outra ponta (A10: device_id vazado permitia forjar
  -- "mesmo aparelho" registrando o ID do outro)
  v := to_jsonb(r) - 'verification_code' - 'code_attempts' - 'code_last_attempt_at'
       - 'passenger_device_id' - 'driver_device_id' - 'coin_held_cents';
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
revoke execute on function public.get_active_ride() from public, anon;
grant execute on function public.get_active_ride() to authenticated;

-- ==================================================================
-- 5) Revisão antifraude com trava de estado (extra seguro)
--    Só decide flag ABERTA; decisão tomada não se desfaz pela outra.
--    Liberar paga o Coin, zera o retido e aplica recuperação de calote,
--    igual ao pagamento normal. p_confirm nulo é recusado (antes marcava
--    liberado sem pagar e o Coin ficava preso para sempre).
-- ==================================================================
create or replace function public.admin_review_fraud(
  p_ride_id uuid default null, p_flag_id uuid default null,
  p_confirm boolean default false, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.rides;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_open integer;
  v_bal integer;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_confirm is null then raise exception 'Informe confirmar ou liberar'; end if;
  if p_ride_id is not null then
    select * into r from public.rides where id = p_ride_id for update;
    if not found then raise exception 'Corrida não encontrada'; end if;
    select count(*) into v_open from public.fraud_flags
     where ride_id = p_ride_id and status = 'open';
    if v_open = 0 then
      raise exception 'Esta corrida não tem sinalização aberta para revisar';
    end if;
    update public.fraud_flags
       set status = case when p_confirm then 'confirmed' else 'released' end,
           reviewed_at = now(), reviewed_by = auth.uid(), review_note = left(v_note, 300)
     where ride_id = p_ride_id and status = 'open';
    if not p_confirm and coalesce(r.coin_held_cents, 0) > 0 then
      v_bal := public.velo_cash_balance(r.passenger_id);
      insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
      values (r.passenger_id, r.id, r.coin_held_cents, 'cashback',
              'Velo Coin da corrida (liberado após revisão)')
      on conflict do nothing;
      if v_bal < 0 then
        perform public.apply_recovery(r.passenger_id, least(r.coin_held_cents, -v_bal));
      end if;
      update public.rides set coin_held_cents = 0 where id = r.id;
    end if;
  elsif p_flag_id is not null then
    update public.fraud_flags
       set status = case when p_confirm then 'confirmed' else 'released' end,
           reviewed_at = now(), reviewed_by = auth.uid(), review_note = left(v_note, 300)
     where id = p_flag_id and status = 'open';
    if not found then
      raise exception 'Esta sinalização já foi revisada';
    end if;
  else
    raise exception 'Informe a corrida ou a sinalização';
  end if;
end;
$$;
revoke execute on function public.admin_review_fraud(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.admin_review_fraud(uuid, uuid, boolean, text) to authenticated;

-- Conferência rápida depois de rodar (só leitura):
-- select kind, status, count(*) from public.fraud_flags group by 1, 2;
-- select count(*) as coin_ainda_retido from public.rides where coin_held_cents > 0;
