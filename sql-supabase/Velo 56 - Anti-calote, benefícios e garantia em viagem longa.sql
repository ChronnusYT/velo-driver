-- Velo 56 - Anti-calote, benefícios e garantia em viagem longa
-- Pacote 54 (app). Decisão do Riccardo em 16/12/2026: boa avaliação ganha
-- vantagem (Velo Coin bônus bancado pela margem da VELO; motorista recebe
-- 85% do valor cheio sempre), baixa avaliação/calote perde a regalia
-- (preço normal, nunca punitivo), reincidência em calote e viagem longa de
-- passageiro sem histórico só com garantia (Pix antecipado parcial direto
-- na chave do motorista, abatido no final). Cartão com teste de saldo
-- (pré-autorização) NÃO entra aqui: ativa com CNPJ + gateway.
-- REGRA DO DONO: contas de teste (profiles.is_test) são isentas de todas
-- as exigências/penalidades deste pacote; corrida is_test também.
-- Transacional e idempotente: se qualquer âncora divergir, aborta tudo.
-- Ordem: depois dos Velos 53, 54 e 55.

begin;

-- ---------------------------------------------------------------------
-- 1) Conta de teste (só existia rides.is_test; agora a conta também)
-- ---------------------------------------------------------------------
alter table public.profiles add column if not exists is_test boolean not null default false;

-- ---------------------------------------------------------------------
-- 2) Limiares editáveis no painel (fare_settings, id = 1)
-- ---------------------------------------------------------------------
alter table public.fare_settings add column if not exists benefit_min_rating numeric not null default 4.8;
alter table public.fare_settings add column if not exists benefit_min_rated integer not null default 5;
alter table public.fare_settings add column if not exists benefit_bonus_pct numeric not null default 3;
alter table public.fare_settings add column if not exists benefit_monthly_cap_cents integer not null default 2000;
alter table public.fare_settings add column if not exists guarantee_long_km numeric not null default 50;
alter table public.fare_settings add column if not exists guarantee_pct numeric not null default 30;
alter table public.fare_settings add column if not exists guarantee_min_rating numeric not null default 4.5;
alter table public.fare_settings add column if not exists guarantee_min_rides integer not null default 5;
alter table public.fare_settings add column if not exists guarantee_unpaid_strikes integer not null default 2;

-- ---------------------------------------------------------------------
-- 3) Garantia registrada na corrida
--    guarantee_status: null (sem garantia) | pendente | passageiro_pagou
--    | confirmada | devolucao_pendente | devolvida
-- ---------------------------------------------------------------------
alter table public.rides add column if not exists guarantee_required boolean not null default false;
alter table public.rides add column if not exists guarantee_cents integer not null default 0;
alter table public.rides add column if not exists guarantee_status text;
alter table public.rides add column if not exists guarantee_paid_at timestamptz;
alter table public.rides add column if not exists guarantee_confirmed_at timestamptz;
alter table public.rides add column if not exists guarantee_refunded_at timestamptz;

-- Idempotência do bônus: um por corrida (mesmo padrão do cashback).
-- kind='admin' com nota própria: não mexe no check de kinds do ledger.
create unique index if not exists velo_cash_one_bonus_ouro
  on public.velo_cash_ledger (ride_id)
  where kind = 'admin' and note like 'Bonus Ouro%';

-- ---------------------------------------------------------------------
-- 4) Nível do passageiro (fonte única: app, painel, triggers)
--    ouro: nota alta + histórico avaliado + sem calote aberto/confirmado
--          recente e saldo Coin não negativo -> Coin bônus.
--    restrito: calote aberto/confirmado recente ou saldo negativo ->
--          sem regalia; reincidência exige garantia em qualquer corrida.
--    padrao: todo o resto (preço normal).
--    Conta de teste: isenta (nível 'teste', sem exigência nem bônus).
-- ---------------------------------------------------------------------
create or replace function public.passenger_benefit(p_user uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  s record;
  p record;
  v_completed integer := 0;
  v_unpaid_open integer := 0;
  v_unpaid_recent integer := 0;
  v_balance integer := 0;
  v_level text := 'padrao';
  v_guarantee_all boolean := false;
  v_trusted_long boolean := false;
begin
  select * into s from public.fare_settings where id = 1;
  select id, rating_avg, rating_count, is_test into p
    from public.profiles where id = p_user;
  if p.id is null then
    return jsonb_build_object('level', 'padrao', 'is_test', false);
  end if;

  select count(*) into v_completed
    from public.rides
   where passenger_id = p_user and status = 'completed' and not coalesce(is_test, false);
  select count(*) filter (where status = 'open'),
         count(*) filter (where status in ('open', 'confirmed')
                            and created_at > now() - interval '180 days')
    into v_unpaid_open, v_unpaid_recent
    from public.unpaid_reports where passenger_id = p_user;
  v_balance := coalesce(public.velo_cash_balance(p_user), 0);

  if coalesce(p.is_test, false) then
    return jsonb_build_object(
      'level', 'teste', 'is_test', true,
      'rating_avg', p.rating_avg, 'rating_count', coalesce(p.rating_count, 0),
      'completed_rides', v_completed, 'unpaid_open', v_unpaid_open,
      'unpaid_recent', v_unpaid_recent, 'bonus_pct', 0,
      'guarantee_all_rides', false, 'trusted_long', true);
  end if;

  if v_unpaid_open > 0 or v_balance < 0 then
    v_level := 'restrito';
  elsif coalesce(p.rating_avg, 0) >= coalesce(s.benefit_min_rating, 4.8)
    and coalesce(p.rating_count, 0) >= coalesce(s.benefit_min_rated, 5)
    and v_unpaid_recent = 0 then
    v_level := 'ouro';
  end if;

  v_guarantee_all := v_unpaid_recent >= coalesce(s.guarantee_unpaid_strikes, 2);
  v_trusted_long := coalesce(p.rating_avg, 0) >= coalesce(s.guarantee_min_rating, 4.5)
    and v_completed >= coalesce(s.guarantee_min_rides, 5)
    and v_unpaid_recent = 0 and v_balance >= 0;

  return jsonb_build_object(
    'level', v_level, 'is_test', false,
    'rating_avg', p.rating_avg, 'rating_count', coalesce(p.rating_count, 0),
    'completed_rides', v_completed, 'unpaid_open', v_unpaid_open,
    'unpaid_recent', v_unpaid_recent,
    'bonus_pct', case when v_level = 'ouro' then coalesce(s.benefit_bonus_pct, 3) else 0 end,
    'guarantee_all_rides', v_guarantee_all,
    'trusted_long', v_trusted_long,
    'guarantee_long_km', coalesce(s.guarantee_long_km, 50),
    'guarantee_pct', coalesce(s.guarantee_pct, 30));
end;
$$;
revoke all on function public.passenger_benefit(uuid) from public, anon;
grant execute on function public.passenger_benefit(uuid) to authenticated;

create or replace function public.my_benefit()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$ select public.passenger_benefit(auth.uid()); $$;
revoke all on function public.my_benefit() from public, anon;
grant execute on function public.my_benefit() to authenticated;

-- ---------------------------------------------------------------------
-- 5) Pedido novo: marca a garantia exigida (cobre request_ride v1-v4,
--    pois é trigger no insert, como block_ride_with_debt).
--    Não bloqueia o pedido: a garantia é paga ao motorista aceito e a
--    corrida não INICIA sem a confirmação dele (seção 6).
-- ---------------------------------------------------------------------
create or replace function public.mark_ride_guarantee()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  b jsonb;
begin
  if coalesce(new.is_test, false) then
    return new;
  end if;
  b := public.passenger_benefit(new.passenger_id);
  if coalesce((b->>'is_test')::boolean, false) then
    return new;
  end if;
  if coalesce((b->>'guarantee_all_rides')::boolean, false)
     or (coalesce(new.distance_km, 0) > coalesce((b->>'guarantee_long_km')::numeric, 50)
         and not coalesce((b->>'trusted_long')::boolean, false)) then
    new.guarantee_required := true;
    new.guarantee_cents := greatest(1, round(coalesce(new.fare_cents, 0)
      * coalesce((b->>'guarantee_pct')::numeric, 30) / 100.0)::integer);
    new.guarantee_status := 'pendente';
  end if;
  return new;
end;
$$;
drop trigger if exists before_ride_guarantee on public.rides;
create trigger before_ride_guarantee
  before insert on public.rides
  for each row execute function public.mark_ride_guarantee();

-- ---------------------------------------------------------------------
-- 6) Corrida com garantia não inicia sem o motorista confirmar o Pix.
--    Cancelamento antes do embarque: devolução integral registrada
--    (o dinheiro foi direto ao motorista; ele devolve por Pix e marca).
-- ---------------------------------------------------------------------
create or replace function public.guard_guarantee_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'in_progress' and old.status is distinct from 'in_progress'
     and coalesce(new.guarantee_required, false)
     and coalesce(new.guarantee_status, '') <> 'confirmada' then
    raise exception 'GARANTIA_PENDENTE: confirme o recebimento da garantia (Pix antecipado) antes de iniciar a corrida.';
  end if;
  if new.status = 'cancelled' and old.status in ('accepted', 'arriving')
     and coalesce(new.guarantee_required, false)
     and coalesce(new.guarantee_status, '') in ('passageiro_pagou', 'confirmada') then
    new.guarantee_status := 'devolucao_pendente';
  end if;
  return new;
end;
$$;
drop trigger if exists before_ride_guarantee_guard on public.rides;
create trigger before_ride_guarantee_guard
  before update of status on public.rides
  for each row execute function public.guard_guarantee_start();

-- ---------------------------------------------------------------------
-- 7) Fluxo da garantia no app (passageiro paga, motorista confirma)
-- ---------------------------------------------------------------------
create or replace function public.ride_guarantee(p_ride_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  r record;
begin
  select id, passenger_id, driver_id, fare_cents, coin_used_cents, status,
         guarantee_required, guarantee_cents, guarantee_status
    into r from public.rides where id = p_ride_id;
  if r.id is null or (auth.uid() <> r.passenger_id and auth.uid() is distinct from r.driver_id
                      and not public.is_admin()) then
    raise exception 'Corrida não encontrada.';
  end if;
  return jsonb_build_object(
    'required', coalesce(r.guarantee_required, false),
    'amount_cents', coalesce(r.guarantee_cents, 0),
    'status', r.guarantee_status,
    'fare_cents', r.fare_cents,
    'remaining_cents', greatest(0, r.fare_cents - coalesce(r.coin_used_cents, 0)
      - case when r.guarantee_status in ('confirmada', 'passageiro_pagou')
             then coalesce(r.guarantee_cents, 0) else 0 end));
end;
$$;
revoke all on function public.ride_guarantee(uuid) from public, anon;
grant execute on function public.ride_guarantee(uuid) to authenticated;

create or replace function public.passenger_mark_guarantee_paid(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rides
     set guarantee_status = 'passageiro_pagou', guarantee_paid_at = now()
   where id = p_ride_id and passenger_id = auth.uid()
     and guarantee_required and guarantee_status = 'pendente'
     and status in ('accepted', 'arriving');
  if not found then
    raise exception 'Garantia não está pendente nesta corrida.';
  end if;
  return public.ride_guarantee(p_ride_id);
end;
$$;
revoke all on function public.passenger_mark_guarantee_paid(uuid) from public, anon;
grant execute on function public.passenger_mark_guarantee_paid(uuid) to authenticated;

create or replace function public.driver_confirm_guarantee(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rides
     set guarantee_status = 'confirmada', guarantee_confirmed_at = now()
   where id = p_ride_id and driver_id = auth.uid()
     and guarantee_required
     and guarantee_status in ('pendente', 'passageiro_pagou')
     and status in ('accepted', 'arriving');
  if not found then
    raise exception 'Garantia não aguardando confirmação nesta corrida.';
  end if;
  return public.ride_guarantee(p_ride_id);
end;
$$;
revoke all on function public.driver_confirm_guarantee(uuid) from public, anon;
grant execute on function public.driver_confirm_guarantee(uuid) to authenticated;

create or replace function public.driver_mark_guarantee_refunded(p_ride_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.rides
     set guarantee_status = 'devolvida', guarantee_refunded_at = now()
   where id = p_ride_id and driver_id = auth.uid()
     and guarantee_status = 'devolucao_pendente';
  if not found then
    raise exception 'Nenhuma devolução pendente nesta corrida.';
  end if;
  return public.ride_guarantee(p_ride_id);
end;
$$;
revoke all on function public.driver_mark_guarantee_refunded(uuid) from public, anon;
grant execute on function public.driver_mark_guarantee_refunded(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- 8) Coin bônus do Passageiro Ouro ao concluir (margem da VELO;
--    motorista recebe 85% do valor cheio, intocado). Teto mensal.
-- ---------------------------------------------------------------------
create or replace function public.grant_benefit_bonus()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  b jsonb;
  s record;
  v_bonus integer;
  v_month integer;
begin
  if new.status <> 'completed' or old.status = 'completed'
     or coalesce(new.is_test, false) then
    return new;
  end if;
  b := public.passenger_benefit(new.passenger_id);
  if coalesce(b->>'level', '') <> 'ouro' then
    return new;
  end if;
  select * into s from public.fare_settings where id = 1;
  v_bonus := floor(coalesce(new.fare_cents, 0)
    * coalesce((b->>'bonus_pct')::numeric, 0) / 100.0)::integer;
  if v_bonus <= 0 then
    return new;
  end if;
  select coalesce(sum(amount_cents), 0) into v_month
    from public.velo_cash_ledger
   where user_id = new.passenger_id and kind = 'admin'
     and note like 'Bonus Ouro%'
     and created_at >= date_trunc('month', now());
  v_bonus := least(v_bonus,
    greatest(0, coalesce(s.benefit_monthly_cap_cents, 2000) - v_month));
  if v_bonus <= 0 then
    return new;
  end if;
  insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
  values (new.passenger_id, new.id, v_bonus, 'admin',
          'Bonus Ouro - boa avaliação (margem VELO)')
  on conflict (ride_id) where kind = 'admin' and note like 'Bonus Ouro%'
  do nothing;
  return new;
end;
$$;
drop trigger if exists on_ride_benefit_bonus on public.rides;
create trigger on_ride_benefit_bonus
  after update of status on public.rides
  for each row execute function public.grant_benefit_bonus();

-- ---------------------------------------------------------------------
-- 9) Painel: limiares, lista por nível, garantias, conta de teste
-- ---------------------------------------------------------------------
create or replace function public.admin_set_anticalote_rules(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Apenas a equipe VELO pode alterar estas regras.';
  end if;
  update public.fare_settings set
    benefit_min_rating = coalesce((p->>'benefit_min_rating')::numeric, benefit_min_rating),
    benefit_min_rated = coalesce((p->>'benefit_min_rated')::integer, benefit_min_rated),
    benefit_bonus_pct = coalesce((p->>'benefit_bonus_pct')::numeric, benefit_bonus_pct),
    benefit_monthly_cap_cents = coalesce((p->>'benefit_monthly_cap_cents')::integer, benefit_monthly_cap_cents),
    guarantee_long_km = coalesce((p->>'guarantee_long_km')::numeric, guarantee_long_km),
    guarantee_pct = coalesce((p->>'guarantee_pct')::numeric, guarantee_pct),
    guarantee_min_rating = coalesce((p->>'guarantee_min_rating')::numeric, guarantee_min_rating),
    guarantee_min_rides = coalesce((p->>'guarantee_min_rides')::integer, guarantee_min_rides),
    guarantee_unpaid_strikes = coalesce((p->>'guarantee_unpaid_strikes')::integer, guarantee_unpaid_strikes)
  where id = 1;
  return (select to_jsonb(f) from public.fare_settings f where id = 1);
end;
$$;
revoke all on function public.admin_set_anticalote_rules(jsonb) from public, anon;
grant execute on function public.admin_set_anticalote_rules(jsonb) to authenticated;

create or replace function public.admin_user_benefits()
returns table (
  user_id uuid, name text, phone text, role text, is_test boolean,
  rating_avg numeric, rating_count integer, level text,
  completed_rides integer, unpaid_recent integer, bonus_pct numeric
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Apenas a equipe VELO pode ver esta lista.';
  end if;
  return query
  select pr.id, pr.name, pr.phone, pr.role, coalesce(pr.is_test, false),
         pr.rating_avg, coalesce(pr.rating_count, 0),
         b->>'level', coalesce((b->>'completed_rides')::integer, 0),
         coalesce((b->>'unpaid_recent')::integer, 0),
         coalesce((b->>'bonus_pct')::numeric, 0)
    from public.profiles pr
    cross join lateral (select public.passenger_benefit(pr.id) as b) x
   order by case b->>'level' when 'restrito' then 0 when 'ouro' then 1
                             when 'teste' then 3 else 2 end, pr.name;
end;
$$;
revoke all on function public.admin_user_benefits() from public, anon;
grant execute on function public.admin_user_benefits() to authenticated;

create or replace function public.admin_set_user_test(p_user uuid, p_test boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Apenas a equipe VELO pode marcar conta de teste.';
  end if;
  update public.profiles set is_test = coalesce(p_test, false) where id = p_user;
end;
$$;
revoke all on function public.admin_set_user_test(uuid, boolean) from public, anon;
grant execute on function public.admin_set_user_test(uuid, boolean) to authenticated;

create or replace function public.admin_guarantees()
returns table (
  ride_id uuid, created_at timestamptz, status text, ride_status text,
  passenger_name text, driver_name text, distance_km numeric,
  fare_cents integer, guarantee_cents integer, guarantee_status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not public.is_admin() then
    raise exception 'Apenas a equipe VELO pode ver as garantias.';
  end if;
  return query
  select r.id, r.created_at, r.guarantee_status, r.status,
         pp.name, dp.name, r.distance_km, r.fare_cents,
         r.guarantee_cents, r.guarantee_status
    from public.rides r
    left join public.profiles pp on pp.id = r.passenger_id
    left join public.profiles dp on dp.id = r.driver_id
   where r.guarantee_required
   order by r.created_at desc
   limit 100;
end;
$$;
revoke all on function public.admin_guarantees() from public, anon;
grant execute on function public.admin_guarantees() to authenticated;

commit;

-- Conferências (só leitura, rode depois):
-- select benefit_min_rating, benefit_min_rated, benefit_bonus_pct,
--        benefit_monthly_cap_cents, guarantee_long_km, guarantee_pct,
--        guarantee_min_rating, guarantee_min_rides, guarantee_unpaid_strikes
--   from public.fare_settings where id = 1;
-- Esperado: 4.8, 5, 3, 2000, 50, 30, 4.5, 5, 2
-- select proname from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and proname in
--   ('passenger_benefit','my_benefit','ride_guarantee',
--    'passenger_mark_guarantee_paid','driver_confirm_guarantee',
--    'driver_mark_guarantee_refunded','admin_set_anticalote_rules',
--    'admin_user_benefits','admin_set_user_test','admin_guarantees')
--  order by 1;
-- Esperado: 10 linhas.
