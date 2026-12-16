-- Velo 42 - Trava antifraude contra chamadas falsas (Pacote 44)
-- Pode rodar mais de uma vez. Só acrescenta: não apaga dados existentes.
-- Rodar ANTES de publicar o OTA do Pacote 44 (o app novo degrada bem sem ele,
-- mas a trava só passa a valer com este SQL aplicado).
--
-- O que esta trava faz, em linguagem simples:
-- 1) Aparelho: o app registra um identificador do celular por conta. Se o
--    passageiro e o motorista estiverem no MESMO aparelho, o aceite é
--    bloqueado (é a mesma pessoa dos dois lados). Muitas contas no mesmo
--    aparelho geram sinalização para revisão no painel (não bloqueia).
-- 2) Par repetido: o mesmo passageiro + motorista fazendo muitas corridas
--    no dia, ou gerando Velo Coin demais no dia, tem o Coin da corrida
--    RETIDO para revisão. A corrida acontece normalmente; só o Coin espera.
-- 3) Deslocamento real: corrida concluída sem rodar de verdade (taxímetro
--    muito abaixo da rota, ou tempo impossível para a distância) não gera
--    Coin até a revisão. Início/fim longe do embarque/destino só sinaliza.
-- 4) Antissabotagem: muitos pedidos ou cancelamentos seguidos da mesma
--    conta geram uma espera curta (cooldown) com mensagem clara.
-- 5) Painel: tela Segurança ganha a lista "Antifraude — chamadas falsas"
--    para confirmar (Coin não é pago) ou liberar (Coin é pago na hora).
--
-- Motorista honesto não é punido: sinalização não bloqueia conta, não tira
-- corrida e não gera multa. Só o Velo Coin da corrida sinalizada espera a
-- revisão, e o crédito do Coin usado pelo passageiro no acerto também
-- espera. Limites ajustáveis na tabela fraud_settings (ver fim do arquivo).

-- ==================================================================
-- 1) Limites da trava (ajustáveis sem mexer em código)
-- ==================================================================
create table if not exists public.fraud_settings (
  id integer primary key default 1 check (id = 1),
  -- corridas concluídas do mesmo par passageiro+motorista por dia sem reter Coin
  pair_rides_day_max integer not null default 3,
  -- Velo Coin (centavos) gerado pelo mesmo par por dia sem reter
  pair_coin_day_max_cents integer not null default 500,
  -- deslocamento mínimo: fração da distância da rota e piso em km
  min_displacement_ratio numeric not null default 0.40,
  min_displacement_km numeric not null default 0.3,
  -- início/fim longe do ponto (só sinaliza, não retém sozinho)
  start_max_km numeric not null default 1.5,
  end_max_km numeric not null default 2.0,
  -- antissabotagem: pedidos e cancelamentos em janela curta
  requests_window_min integer not null default 10,
  requests_max integer not null default 5,
  cancels_window_min integer not null default 30,
  cancels_max integer not null default 3,
  cooldown_min integer not null default 15,
  -- contas distintas no mesmo aparelho em 30 dias (só sinaliza)
  device_accounts_max integer not null default 3,
  updated_at timestamptz not null default now()
);
insert into public.fraud_settings (id) values (1) on conflict (id) do nothing;
alter table public.fraud_settings enable row level security;
revoke all on public.fraud_settings from anon, authenticated;
-- (sem acesso direto: só as funções abaixo leem)

-- ==================================================================
-- 2) Aparelhos por conta
-- ==================================================================
create table if not exists public.user_devices (
  user_id uuid not null references public.profiles (id) on delete cascade,
  device_id text not null check (length(device_id) between 8 and 80),
  platform text,
  model text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (user_id, device_id)
);
create index if not exists user_devices_device_idx on public.user_devices (device_id, last_seen_at desc);
alter table public.user_devices enable row level security;
revoke all on public.user_devices from anon, authenticated;

alter table public.rides add column if not exists passenger_device_id text;
alter table public.rides add column if not exists driver_device_id text;
alter table public.rides add column if not exists start_distance_km numeric;
alter table public.rides add column if not exists end_distance_km numeric;
-- Velo Coin da corrida retido aguardando revisão antifraude (0 = nada retido)
alter table public.rides add column if not exists coin_held_cents integer not null default 0;

-- aparelho mais recente de um usuário (null se o app ainda não registrou)
create or replace function public.latest_device(p_user uuid)
returns text
language sql stable security definer set search_path = ''
as $$
  select device_id from public.user_devices
   where user_id = p_user
   order by last_seen_at desc
   limit 1;
$$;
revoke all on function public.latest_device(uuid) from public, anon, authenticated;

-- ==================================================================
-- 3) Sinalizações antifraude (revisão no painel)
-- ==================================================================
create table if not exists public.fraud_flags (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid references public.rides (id) on delete set null,
  passenger_id uuid references public.profiles (id),
  driver_id uuid references public.profiles (id),
  kind text not null check (kind in (
    'mesmo_aparelho', 'multi_contas_aparelho', 'par_repetido', 'par_coin',
    'sem_deslocamento', 'inicio_longe', 'fim_longe', 'cancelamentos_serie')),
  detail jsonb not null default '{}'::jsonb,
  status text not null default 'open' check (status in ('open', 'confirmed', 'released')),
  created_at timestamptz not null default now(),
  reviewed_at timestamptz,
  reviewed_by uuid references public.profiles (id),
  review_note text
);
create index if not exists fraud_flags_status_idx on public.fraud_flags (status, created_at desc);
create index if not exists fraud_flags_ride_idx on public.fraud_flags (ride_id);
create unique index if not exists fraud_flags_ride_kind_uq
  on public.fraud_flags (ride_id, kind) where ride_id is not null;
alter table public.fraud_flags enable row level security;
revoke all on public.fraud_flags from anon, authenticated;

-- registra uma sinalização (idempotente por corrida+tipo)
create or replace function public.flag_fraud(
  p_ride uuid, p_passenger uuid, p_driver uuid, p_kind text, p_detail jsonb default '{}'::jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.fraud_flags (ride_id, passenger_id, driver_id, kind, detail)
  values (p_ride, p_passenger, p_driver, p_kind, coalesce(p_detail, '{}'::jsonb))
  on conflict do nothing;
exception when others then
  -- sinalizar nunca pode quebrar a corrida
  null;
end;
$$;
revoke all on function public.flag_fraud(uuid, uuid, uuid, text, jsonb) from public, anon, authenticated;

-- o app chama ao abrir/logar: registra o aparelho desta conta
create or replace function public.register_device(p_device_id text, p_platform text default null, p_model text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  s public.fraud_settings;
  v_accounts integer;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if coalesce(length(trim(p_device_id)), 0) < 8 then return; end if;
  insert into public.user_devices (user_id, device_id, platform, model)
  values (v_uid, left(trim(p_device_id), 80), left(p_platform, 30), left(p_model, 80))
  on conflict (user_id, device_id) do update
     set last_seen_at = now(),
         platform = coalesce(excluded.platform, public.user_devices.platform),
         model = coalesce(excluded.model, public.user_devices.model);
  -- muitas contas no mesmo aparelho: só sinaliza para revisão
  select * into s from public.fraud_settings where id = 1;
  select count(distinct user_id) into v_accounts
    from public.user_devices
   where device_id = left(trim(p_device_id), 80)
     and last_seen_at > now() - interval '30 days';
  if v_accounts > coalesce(s.device_accounts_max, 3)
     and not exists (select 1 from public.fraud_flags
                      where kind = 'multi_contas_aparelho' and status = 'open'
                        and detail ->> 'device_id' = left(trim(p_device_id), 80)) then
    insert into public.fraud_flags (passenger_id, kind, detail)
    values (v_uid, 'multi_contas_aparelho',
            jsonb_build_object('device_id', left(trim(p_device_id), 80), 'contas', v_accounts));
  end if;
exception when others then
  null; -- registrar aparelho nunca trava o app
end;
$$;
revoke execute on function public.register_device(text, text, text) from public, anon;
grant execute on function public.register_device(text, text, text) to authenticated;

-- ==================================================================
-- 4) Pedido de corrida: aparelho do passageiro + antissabotagem
-- ==================================================================
create or replace function public.guard_ride_request()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  s public.fraud_settings;
  v_requests integer;
  v_cancels integer;
  v_oldest timestamptz;
  v_wait integer;
begin
  if coalesce(new.is_test, false) then return new; end if;
  -- equipe VELO não entra na trava (testes internos)
  if exists (select 1 from public.profiles where id = new.passenger_id and role = 'admin') then
    return new;
  end if;
  new.passenger_device_id := coalesce(new.passenger_device_id, public.latest_device(new.passenger_id));
  select * into s from public.fraud_settings where id = 1;
  if s is null then return new; end if;

  select count(*), min(created_at) into v_requests, v_oldest
    from public.rides
   where passenger_id = new.passenger_id and not coalesce(is_test, false)
     and created_at > now() - make_interval(mins => s.requests_window_min);
  if v_requests >= s.requests_max then
    v_wait := greatest(1, ceil(extract(epoch from
      (v_oldest + make_interval(mins => s.cooldown_min) - now())) / 60))::integer;
    raise exception 'AGUARDE: você fez vários pedidos em pouco tempo. Tente de novo em % min.', v_wait;
  end if;

  select count(*) into v_cancels
    from public.rides
   where passenger_id = new.passenger_id and not coalesce(is_test, false)
     and status = 'cancelled' and cancelled_by = new.passenger_id
     and cancelled_at > now() - make_interval(mins => s.cancels_window_min);
  if v_cancels >= s.cancels_max then
    perform public.flag_fraud(null, new.passenger_id, null, 'cancelamentos_serie',
      jsonb_build_object('cancelamentos', v_cancels, 'janela_min', s.cancels_window_min));
    raise exception 'AGUARDE: vários pedidos foram cancelados em pouco tempo. Tente de novo em % min.', s.cooldown_min;
  end if;
  return new;
end;
$$;
revoke all on function public.guard_ride_request() from public, anon, authenticated;
drop trigger if exists before_ride_request_guard on public.rides;
create trigger before_ride_request_guard before insert on public.rides
for each row execute function public.guard_ride_request();

-- ==================================================================
-- 5) Aceite: mesma pessoa / mesmo aparelho dos dois lados não aceita
-- ==================================================================
create or replace function public.guard_ride_accept()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_driver_device text;
  v_passenger_device text;
begin
  if new.driver_id is null or coalesce(new.is_test, false) then return new; end if;
  if old.driver_id is not null and old.driver_id = new.driver_id then return new; end if;
  if new.driver_id = new.passenger_id then
    raise exception 'Esta corrida não pode ser aceita pela mesma conta que pediu.';
  end if;
  v_driver_device := public.latest_device(new.driver_id);
  v_passenger_device := coalesce(new.passenger_device_id, public.latest_device(new.passenger_id));
  new.driver_device_id := coalesce(new.driver_device_id, v_driver_device);
  if v_driver_device is not null and v_passenger_device is not null
     and v_driver_device = v_passenger_device then
    raise exception 'Esta corrida foi pedida neste mesmo aparelho e não pode ser aceita por aqui.';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_ride_accept() from public, anon, authenticated;
drop trigger if exists before_ride_accept_guard on public.rides;
create trigger before_ride_accept_guard before update of driver_id on public.rides
for each row execute function public.guard_ride_accept();

-- ==================================================================
-- 6) Início da corrida: distância do motorista até o embarque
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
  v_km := public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng);
  new.start_distance_km := round(v_km::numeric, 3);
  select * into s from public.fraud_settings where id = 1;
  if not coalesce(new.is_test, false) and v_km > coalesce(s.start_max_km, 1.5) then
    perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'inicio_longe',
      jsonb_build_object('distancia_km', round(v_km::numeric, 2)));
  end if;
  return new;
end;
$$;
revoke all on function public.guard_ride_start() from public, anon, authenticated;
drop trigger if exists before_ride_start_guard on public.rides;
create trigger before_ride_start_guard before update of status on public.rides
for each row execute function public.guard_ride_start();

-- ==================================================================
-- 7) Conclusão: avaliação antifraude + Velo Coin retido ou liberado
--    (substitui give_velo_cash do Velo 37 mantendo a regra de pontos)
-- ==================================================================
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
    -- fim longe do destino: só sinaliza
    select * into d from public.drivers where id = new.driver_id;
    if d.lat is not null and d.lng is not null then
      v_end_km := public.haversine_km(d.lat, d.lng, new.dest_lat, new.dest_lng);
      update public.rides set end_distance_km = round(v_end_km::numeric, 3) where id = new.id;
      if v_end_km > s.end_max_km then
        perform public.flag_fraud(new.id, new.passenger_id, new.driver_id, 'fim_longe',
          jsonb_build_object('distancia_km', round(v_end_km::numeric, 2)));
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
    -- Coin retido: não entra no saldo até a revisão no painel liberar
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
-- o gatilho on_ride_velo_cash já existe (Velo 13) e passa a usar esta versão
-- da função; NÃO criar outro gatilho, senão o Coin seria pago em dobro.

-- ==================================================================
-- 8) Acerto: crédito do Coin usado só entra sem sinalização aberta
--    (substitui unpaid_credit do Velo 37 mantendo o restante da regra;
--    se a revisão liberar depois do fechamento, o crédito entra na
--    semana da liberação)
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
                           where f.ride_id = r.id and f.status in ('open', 'confirmed'))
          and (
            (r.completed_at >= p_from and r.completed_at < p_to)
            or exists (select 1 from public.fraud_flags f
                        where f.ride_id = r.id and f.status = 'released'
                          and f.reviewed_at >= p_from and f.reviewed_at < p_to
                          and r.completed_at < p_from)
          ))
  )::integer;
$$;
revoke all on function public.unpaid_credit(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- ==================================================================
-- 9) Painel: lista de sinalizações e revisão (confirmar x liberar)
-- ==================================================================
create or replace function public.admin_fraud_flags(p_status text default 'open')
returns table (
  id uuid, ride_id uuid, kind text, detail jsonb, status text, created_at timestamptz,
  passenger_name text, driver_name text, coin_held_cents integer, coin_used_cents integer,
  fare_cents integer, origin_address text, dest_address text, ride_status text,
  verification_code text, reviewed_at timestamptz, review_note text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select f.id, f.ride_id, f.kind, f.detail, f.status, f.created_at,
           pp.full_name, dp.full_name,
           coalesce(r.coin_held_cents, 0), coalesce(r.coin_used_cents, 0),
           r.fare_cents, r.origin_address, r.dest_address, r.status,
           r.verification_code, f.reviewed_at, f.review_note
      from public.fraud_flags f
      left join public.profiles pp on pp.id = f.passenger_id
      left join public.profiles dp on dp.id = f.driver_id
      left join public.rides r on r.id = f.ride_id
     where coalesce(p_status, 'open') = 'all' or f.status = p_status
     order by f.created_at desc
     limit 200;
end;
$$;
revoke execute on function public.admin_fraud_flags(text) from public, anon;
grant execute on function public.admin_fraud_flags(text) to authenticated;

-- Revisão é por corrida (todas as sinalizações abertas dela de uma vez).
-- Confirmar: Coin retido não é pago e o crédito no acerto não entra.
-- Liberar: Coin retido é pago na hora ao passageiro e o crédito volta
-- ao acerto. Sinalização sem corrida (aparelho/cancelamentos) usa p_flag_id.
create or replace function public.admin_review_fraud(
  p_ride_id uuid default null, p_flag_id uuid default null,
  p_confirm boolean default false, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  r public.rides;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_ride_id is not null then
    select * into r from public.rides where id = p_ride_id for update;
    if not found then raise exception 'Corrida não encontrada'; end if;
    update public.fraud_flags
       set status = case when p_confirm then 'confirmed' else 'released' end,
           reviewed_at = now(), reviewed_by = auth.uid(), review_note = left(v_note, 300)
     where ride_id = p_ride_id and status = 'open';
    if not p_confirm and coalesce(r.coin_held_cents, 0) > 0 then
      insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
      values (r.passenger_id, r.id, r.coin_held_cents, 'cashback',
              'Velo Coin da corrida (liberado após revisão)')
      on conflict do nothing;
      update public.rides set coin_held_cents = 0 where id = r.id;
    end if;
  elsif p_flag_id is not null then
    update public.fraud_flags
       set status = case when p_confirm then 'confirmed' else 'released' end,
           reviewed_at = now(), reviewed_by = auth.uid(), review_note = left(v_note, 300)
     where id = p_flag_id and status = 'open';
  else
    raise exception 'Informe a corrida ou a sinalização';
  end if;
end;
$$;
revoke execute on function public.admin_review_fraud(uuid, uuid, boolean, text) from public, anon;
grant execute on function public.admin_review_fraud(uuid, uuid, boolean, text) to authenticated;

-- Conferência rápida depois de rodar (só leitura):
-- select * from public.fraud_settings;
-- select kind, status, count(*) from public.fraud_flags group by 1, 2;
