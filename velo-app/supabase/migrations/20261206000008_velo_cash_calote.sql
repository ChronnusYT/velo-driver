-- Velo 13 - Velo Cash, calote em dinheiro e cancelamento com motivo
-- Pode rodar mais de uma vez.
--
-- Como funciona o "deixa para a próxima":
--  * Toda corrida concluída dá Velo Cash ao passageiro (% configurável).
--  * Se o passageiro não pagar em dinheiro, o motorista marca "Não pagou"
--    em até 3 horas. O valor é cobrado do Velo Cash; o que faltar fica
--    como pendência (saldo negativo) e o passageiro não pede nova corrida
--    até regularizar.
--  * No acerto semanal o motorista recebe o que foi coberto pelo Velo Cash
--    e não paga a comissão daquela corrida. O que o passageiro pagar depois
--    também vai para o motorista.
--  * O passageiro pode contestar em 48 h; a equipe decide.

alter table public.fare_settings add column if not exists velo_cash_pct numeric(5,2) not null default 2
  check (velo_cash_pct between 0 and 20);
alter table public.weekly_statements add column if not exists adjustments_cents integer not null default 0;

-- ------------------------------------------------------------------
-- Extrato do Velo Cash (o saldo é a soma; negativo = pendência)
-- ------------------------------------------------------------------
create table if not exists public.velo_cash_ledger (
  id           uuid primary key default gen_random_uuid(),
  user_id      uuid not null references public.profiles (id) on delete cascade,
  ride_id      uuid references public.rides (id) on delete set null,
  amount_cents integer not null check (amount_cents <> 0),
  kind         text not null check (kind in ('cashback', 'unpaid_charge', 'debt_payment', 'refund', 'admin')),
  note         text,
  created_at   timestamptz not null default now()
);
create index if not exists velo_cash_user_idx on public.velo_cash_ledger (user_id, created_at desc);
create unique index if not exists velo_cash_one_cashback on public.velo_cash_ledger (ride_id) where kind = 'cashback';
alter table public.velo_cash_ledger enable row level security;
revoke all on public.velo_cash_ledger from anon, authenticated;
grant select on public.velo_cash_ledger to authenticated;
drop policy if exists velo_cash_select on public.velo_cash_ledger;
create policy velo_cash_select on public.velo_cash_ledger for select to authenticated
using (user_id = (select auth.uid()) or (select public.is_admin()));

create table if not exists public.unpaid_reports (
  id                 uuid primary key default gen_random_uuid(),
  ride_id            uuid not null unique references public.rides (id) on delete cascade,
  driver_id          uuid not null references public.drivers (id),
  passenger_id       uuid not null references public.profiles (id),
  fare_cents         integer not null,
  covered_cents      integer not null default 0,
  waived_commission_cents integer not null default 0,
  recovered_cents    integer not null default 0,
  recovered_at       timestamptz,
  status             text not null default 'open' check (status in ('open', 'disputed', 'confirmed', 'rejected')),
  dispute_text       text,
  admin_note         text,
  created_at         timestamptz not null default now(),
  resolved_at        timestamptz
);
alter table public.unpaid_reports enable row level security;
revoke all on public.unpaid_reports from anon, authenticated;
grant select on public.unpaid_reports to authenticated;
drop policy if exists unpaid_select on public.unpaid_reports;
create policy unpaid_select on public.unpaid_reports for select to authenticated
using (driver_id = (select auth.uid()) or passenger_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.velo_cash_balance(p_user uuid)
returns integer
language sql stable security definer set search_path = ''
as $$ select coalesce(sum(amount_cents), 0)::integer from public.velo_cash_ledger where user_id = p_user $$;

-- Crédito do motorista no acerto: coberto pelo Velo Cash + comissão perdoada
-- (calotes da semana) + o que o passageiro pagou depois (recuperado na semana).
create or replace function public.unpaid_credit(p_driver uuid, p_from timestamptz, p_to timestamptz)
returns integer
language sql stable security definer set search_path = ''
as $$
  select (coalesce(sum(case when created_at >= p_from and created_at < p_to
                            then covered_cents + waived_commission_cents else 0 end), 0)
        + coalesce(sum(case when recovered_at >= p_from and recovered_at < p_to
                            then recovered_cents else 0 end), 0))::integer
    from public.unpaid_reports
   where driver_id = p_driver and status <> 'rejected'
$$;

-- Dinheiro que entra para quem tem pendência vai para os motoristas lesados (mais antigo primeiro)
create or replace function public.apply_recovery(p_user uuid, p_amount integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_left integer := p_amount;
  u record;
  v_take integer;
begin
  for u in select * from public.unpaid_reports
            where passenger_id = p_user and status in ('open', 'confirmed')
              and fare_cents - covered_cents - recovered_cents > 0
            order by created_at for update loop
    exit when v_left <= 0;
    v_take := least(v_left, u.fare_cents - u.covered_cents - u.recovered_cents);
    update public.unpaid_reports set recovered_cents = recovered_cents + v_take, recovered_at = now() where id = u.id;
    v_left := v_left - v_take;
  end loop;
end;
$$;

-- Velo Cash a cada corrida concluída (abate a pendência primeiro)
create or replace function public.give_velo_cash()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_pct numeric;
  v_amt integer;
  v_bal integer;
begin
  if new.status = 'completed' and old.status is distinct from 'completed' then
    select velo_cash_pct into v_pct from public.fare_settings where id = 1;
    v_amt := floor(new.fare_cents * coalesce(v_pct, 0) / 100)::integer;
    if v_amt > 0 then
      v_bal := public.velo_cash_balance(new.passenger_id);
      insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
      values (new.passenger_id, new.id, v_amt, 'cashback', 'Velo Cash da corrida')
      on conflict do nothing;
      if v_bal < 0 then perform public.apply_recovery(new.passenger_id, least(v_amt, -v_bal)); end if;
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists on_ride_velo_cash on public.rides;
create trigger on_ride_velo_cash after update of status on public.rides
for each row execute function public.give_velo_cash();

-- Com pendência, não pede nova corrida
create or replace function public.block_ride_with_debt()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v_bal integer := public.velo_cash_balance(new.passenger_id);
begin
  if v_bal < 0 then
    raise exception 'Você tem uma pendência de R$ % de uma corrida em dinheiro não paga. Regularize em Menu › Velo Cash para pedir outra corrida.',
      replace(to_char(-v_bal / 100.0, 'FM999990.00'), '.', ',');
  end if;
  return new;
end;
$$;
drop trigger if exists before_ride_debt on public.rides;
create trigger before_ride_debt before insert on public.rides
for each row execute function public.block_ride_with_debt();

-- ------------------------------------------------------------------
-- Motorista: "o passageiro não pagou"
-- ------------------------------------------------------------------
create or replace function public.report_unpaid(p_ride_id uuid)
returns public.unpaid_reports
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_bal integer;
  v_cov integer;
  u public.unpaid_reports;
  v_token text;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.driver_id is distinct from v_uid then raise exception 'Sem permissão para esta corrida'; end if;
  if r.status <> 'completed' then raise exception 'Só depois de finalizar a corrida'; end if;
  if r.payment_method <> 'cash' then raise exception 'Esta corrida não foi em dinheiro'; end if;
  if r.completed_at < now() - interval '3 hours' then raise exception 'O prazo para avisar é de 3 horas após a corrida'; end if;
  if exists (select 1 from public.unpaid_reports where ride_id = p_ride_id) then raise exception 'Você já avisou sobre esta corrida'; end if;

  v_bal := public.velo_cash_balance(r.passenger_id);
  v_cov := least(r.fare_cents, greatest(v_bal, 0));
  insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
  values (r.passenger_id, r.id, -r.fare_cents, 'unpaid_charge', 'Corrida em dinheiro não paga ao motorista');
  insert into public.unpaid_reports (ride_id, driver_id, passenger_id, fare_cents, covered_cents, waived_commission_cents)
  values (r.id, v_uid, r.passenger_id, r.fare_cents, v_cov, r.commission_cents)
  returning * into u;

  select push_token into v_token from public.profiles where id = r.passenger_id;
  if v_token is not null then
    perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
      'to', v_token, 'sound', 'default',
      'title', 'Corrida não paga',
      'body', 'O motorista informou que a corrida de ' || replace(to_char(r.fare_cents / 100.0, 'FM999990.00'), '.', ',')
              || ' reais não foi paga. O valor foi cobrado do seu Velo Cash. Se pagou, conteste no app.')));
  end if;
  return u;
end;
$$;

-- Passageiro contesta (pagou, mas o motorista marcou)
create or replace function public.dispute_unpaid(p_ride_id uuid, p_text text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(length(trim(p_text)), 0) < 10 then raise exception 'Conte em poucas palavras o que aconteceu'; end if;
  update public.unpaid_reports set status = 'disputed', dispute_text = left(trim(p_text), 500)
   where ride_id = p_ride_id and passenger_id = auth.uid() and status = 'open'
     and created_at > now() - interval '48 hours';
  if not found then raise exception 'Não há cobrança aberta para contestar (prazo de 48 horas)'; end if;
end;
$$;

create or replace function public.admin_resolve_unpaid(p_id uuid, p_valid boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare u public.unpaid_reports;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  select * into u from public.unpaid_reports where id = p_id and status in ('open', 'disputed') for update;
  if not found then raise exception 'Cobrança não encontrada ou já resolvida'; end if;
  if p_valid then
    update public.unpaid_reports set status = 'confirmed', admin_note = p_note, resolved_at = now() where id = p_id;
  else
    update public.unpaid_reports set status = 'rejected', admin_note = p_note, resolved_at = now() where id = p_id;
    insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
    values (u.passenger_id, u.ride_id, u.fare_cents, 'refund', coalesce(p_note, 'Cobrança cancelada pela equipe VELO'));
  end if;
end;
$$;

-- Equipe registra pagamento da pendência (Pix recebido) ou ajuste
create or replace function public.admin_add_velo_cash(p_user uuid, p_amount integer, p_kind text, p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_bal integer;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_kind not in ('debt_payment', 'admin') then raise exception 'Tipo inválido'; end if;
  if coalesce(p_amount, 0) = 0 then raise exception 'Valor inválido'; end if;
  v_bal := public.velo_cash_balance(p_user);
  insert into public.velo_cash_ledger (user_id, amount_cents, kind, note) values (p_user, p_amount, p_kind, left(p_note, 300));
  if p_amount > 0 and v_bal < 0 then perform public.apply_recovery(p_user, least(p_amount, -v_bal)); end if;
end;
$$;

create or replace function public.my_velo_cash()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'balance_cents', public.velo_cash_balance(auth.uid()),
    'pct', (select velo_cash_pct from public.fare_settings where id = 1),
    'history', coalesce((select jsonb_agg(x order by x.created_at desc) from (
        select id, ride_id, amount_cents, kind, note, created_at from public.velo_cash_ledger
         where user_id = auth.uid() order by created_at desc limit 50) x), '[]'::jsonb),
    'open_reports', coalesce((select jsonb_agg(jsonb_build_object(
        'ride_id', u.ride_id, 'fare_cents', u.fare_cents, 'status', u.status, 'created_at', u.created_at,
        'can_dispute', u.status = 'open' and u.created_at > now() - interval '48 hours'))
       from public.unpaid_reports u where u.passenger_id = auth.uid() and u.status in ('open', 'disputed')), '[]'::jsonb)
  )
$$;

-- ------------------------------------------------------------------
-- Cancelamento com motivo (motorista e passageiro)
-- Motorista: "passageiro não apareceu" encerra a corrida; os outros
-- motivos devolvem a corrida para a fila.
-- ------------------------------------------------------------------
create or replace function public.cancel_ride_v2(p_ride_id uuid, p_reason text)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found then raise exception 'Corrida não encontrada'; end if;
  if r.driver_id = v_uid and p_reason = 'passageiro_nao_apareceu' then
    if r.status <> 'arriving' then raise exception 'Marque "Cheguei ao local" antes de cancelar por não comparecimento'; end if;
    update public.rides
       set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid, cancel_reason = 'Passageiro não apareceu'
     where id = p_ride_id returning * into r;
    return r;
  end if;
  r := public.cancel_ride(p_ride_id, left(coalesce(p_reason, ''), 300));
  if r.driver_id is null and r.status = 'requested' then
    update public.rides set cancel_reason = left('motorista: ' || coalesce(p_reason, ''), 300) where id = p_ride_id returning * into r;
  end if;
  return r;
end;
$$;

create or replace function public.close_week(p_week date)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  st public.fare_settings;
  v_end timestamptz;
  v_from timestamptz;
  v_drv uuid;
  v_count integer := 0;
  v_rides integer; v_gross integer; v_comm integer; v_gb integer;
  v_net integer; v_cap integer; v_used integer;
  v_stmt uuid;
  v_adj integer;
  ins record;
  sub record;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if extract(isodow from p_week) <> 1 then raise exception 'A semana começa na segunda-feira'; end if;
  if p_week + 7 > (now() at time zone 'America/Fortaleza')::date then
    raise exception 'Só dá para fechar semanas que já terminaram';
  end if;

  select * into st from public.fare_settings where id = 1;
  v_from := p_week::timestamp at time zone 'America/Fortaleza';
  v_end  := (p_week + 7)::timestamp at time zone 'America/Fortaleza';

  -- mensalidades: gera as metades dos ciclos que começaram até esta semana
  for sub in select * from public.carry_subscriptions
              where billing = 'monthly' and status in ('active', 'suspended')
                and next_cycle_on is not null and next_cycle_on <= p_week
              for update loop
    while sub.next_cycle_on is not null and sub.next_cycle_on <= p_week loop
      insert into public.carry_installments (subscription_id, driver_id, amount_cents, due_week) values
        (sub.id, sub.driver_id, sub.price_cents - sub.price_cents / 2, sub.next_cycle_on),
        (sub.id, sub.driver_id, sub.price_cents / 2, sub.next_cycle_on + 7);
      sub.next_cycle_on := public.week_start_of((sub.next_cycle_on + interval '1 month')::timestamp at time zone 'America/Fortaleza');
    end loop;
    update public.carry_subscriptions set next_cycle_on = sub.next_cycle_on where id = sub.id;
  end loop;

  for v_drv in
    select distinct x.driver_id from (
      select r.driver_id from public.rides r
       where r.status = 'completed' and r.completed_at >= v_from and r.completed_at < v_end
      union
      select i.driver_id from public.carry_installments i
       where i.status = 'pending' and i.due_week <= p_week
      union
      select u.driver_id from public.unpaid_reports u
       where u.status <> 'rejected'
         and ((u.created_at >= v_from and u.created_at < v_end)
              or (u.recovered_at >= v_from and u.recovered_at < v_end))
    ) x
    where x.driver_id is not null
      and not exists (select 1 from public.weekly_statements w
                       where w.driver_id = x.driver_id and w.week_start = p_week)
  loop
    select count(*), coalesce(sum(fare_cents), 0), coalesce(sum(commission_cents), 0), coalesce(sum(giroback_cents), 0)
      into v_rides, v_gross, v_comm, v_gb
      from public.rides
     where driver_id = v_drv and status = 'completed' and completed_at >= v_from and completed_at < v_end;

    v_net := v_gross - v_comm + v_gb;
    v_adj := public.unpaid_credit(v_drv, v_from, v_end);
    v_cap := case when v_net >= st.carry_min_week_cents then floor(v_net * st.carry_cap_pct / 100)::integer else 0 end;
    v_used := 0;

    insert into public.weekly_statements
      (driver_id, week_start, rides_count, gross_cents, commission_cents, giroback_cents, net_earnings_cents, carry_cap_cents, adjustments_cents)
    values (v_drv, p_week, v_rides, v_gross, v_comm, v_gb, v_net, v_cap, v_adj)
    returning id into v_stmt;

    -- parcelas vencidas, da mais antiga para a mais nova
    for ins in select i.* from public.carry_installments i
                where i.driver_id = v_drv and i.status = 'pending' and i.due_week <= p_week
                order by i.due_week, i.created_at
                for update loop
      if v_cap - v_used >= ins.amount_cents then
        update public.carry_installments
           set status = 'paid', paid_at = now(), statement_id = v_stmt
         where id = ins.id;
        v_used := v_used + ins.amount_cents;
      elsif v_cap - v_used > 0 then
        -- paga uma parte; o resto continua pendente e conta como adiamento
        insert into public.carry_installments
          (subscription_id, driver_id, amount_cents, due_week, status, paid_at, statement_id)
        values (ins.subscription_id, v_drv, v_cap - v_used, ins.due_week, 'paid', now(), v_stmt);
        update public.carry_installments
           set amount_cents = ins.amount_cents - (v_cap - v_used), deferrals = deferrals + 1
         where id = ins.id;
        v_used := v_cap;
      else
        update public.carry_installments set deferrals = deferrals + 1 where id = ins.id;
      end if;
    end loop;

    update public.weekly_statements
       set carry_cents = v_used, balance_cents = v_gb - v_comm - v_used + v_adj
     where id = v_stmt;

    -- situação dos planos deste motorista
    for sub in select s.* from public.carry_subscriptions s where s.driver_id = v_drv for update loop
      -- carência começa a contar no primeiro pagamento
      if sub.benefits_from is null and exists (
           select 1 from public.carry_installments where subscription_id = sub.id and status = 'paid') then
        update public.carry_subscriptions set benefits_from = p_week + 6 + sub.grace_days where id = sub.id;
      end if;

      if sub.status in ('active', 'suspended') then
        if exists (select 1 from public.carry_installments
                    where subscription_id = sub.id and status = 'pending' and deferrals >= 2) then
          update public.carry_subscriptions set status = 'suspended' where id = sub.id;
        elsif sub.billing = 'one_time' and not exists (
                select 1 from public.carry_installments where subscription_id = sub.id and status = 'pending') then
          update public.carry_subscriptions set status = 'finished' where id = sub.id;
        else
          update public.carry_subscriptions set status = 'active' where id = sub.id;
        end if;
      end if;
    end loop;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

create or replace function public.my_week_preview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  st public.fare_settings;
  v_wk date := public.week_start_of(now());
  v_from timestamptz := public.week_start_of(now())::timestamp at time zone 'America/Fortaleza';
  v_rides integer; v_gross integer; v_comm integer; v_gb integer; v_km numeric;
  v_due integer;
  v_net integer; v_cap integer;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  select * into st from public.fare_settings where id = 1;

  select count(*), coalesce(sum(fare_cents), 0), coalesce(sum(commission_cents), 0),
         coalesce(sum(giroback_cents), 0), coalesce(round(sum(meter_km), 1), 0)
    into v_rides, v_gross, v_comm, v_gb, v_km
    from public.rides
   where driver_id = v_uid and status = 'completed' and completed_at >= v_from;

  select coalesce(sum(amount_cents), 0) into v_due
    from public.carry_installments
   where driver_id = v_uid and status = 'pending' and due_week <= v_wk;

  v_net := v_gross - v_comm + v_gb;
  v_cap := case when v_net >= st.carry_min_week_cents then floor(v_net * st.carry_cap_pct / 100)::integer else 0 end;

  return jsonb_build_object(
    'week_start', v_wk,
    'rides', v_rides,
    'km', v_km,
    'gross_cents', v_gross,
    'commission_cents', v_comm,
    'giroback_cents', v_gb,
    'net_earnings_cents', v_net,
    'carry_due_cents', v_due,
    'carry_cap_cents', v_cap,
    'carry_estimate_cents', least(v_due, v_cap),
    'balance_estimate_cents', v_gb - v_comm - least(v_due, v_cap)
                              + public.unpaid_credit(v_uid, v_from, now() + interval '1 day'),
    'adjustments_cents', public.unpaid_credit(v_uid, v_from, now() + interval '1 day'),
    'carry_cap_pct', st.carry_cap_pct,
    'carry_min_week_cents', st.carry_min_week_cents
  );
end;
$$;

-- ------------------------------------------------------------------
-- Chegando ao destino (a 400 m): avisa os dois, uma vez por corrida.
--  * Passageiro: lembrete de celular, carteira e pertences.
--  * Motorista: volte ao VELO para finalizar (útil quando está no Waze/Maps).
-- Roda a cada posição do motorista, inclusive com o app em segundo plano.
-- ------------------------------------------------------------------
alter table public.rides add column if not exists near_dest_at timestamptz;

create or replace function public.notify_near_destination()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r public.rides;
  v_msgs jsonb := '[]'::jsonb;
  v_tok text;
begin
  if new.lat is null or (old.lat is not distinct from new.lat and old.lng is not distinct from new.lng) then
    return new;
  end if;
  select * into r from public.rides
   where driver_id = new.id and status = 'in_progress' and near_dest_at is null
   limit 1;
  if not found then return new; end if;
  if public.haversine_km(new.lat, new.lng, r.dest_lat, r.dest_lng) > 0.4 then return new; end if;

  update public.rides set near_dest_at = now() where id = r.id;

  select push_token into v_tok from public.profiles where id = r.passenger_id;
  if v_tok is not null then
    v_msgs := v_msgs || jsonb_build_object('to', v_tok, 'sound', 'default', 'priority', 'high',
      'title', 'Chegando ao destino',
      'body', 'Antes de descer, confira celular, carteira, documentos, chaves e sacolas.',
      'data', jsonb_build_object('type', 'near_destination', 'ride_id', r.id));
  end if;
  select push_token into v_tok from public.profiles where id = new.id;
  if v_tok is not null then
    v_msgs := v_msgs || jsonb_build_object('to', v_tok, 'sound', 'default', 'priority', 'high',
      'channelId', 'corridas',
      'title', 'Chegando ao destino',
      'body', 'Toque para voltar à VELO e finalizar a corrida' ||
              case when r.payment_method = 'cash' then ' (receber em dinheiro).' else '.' end,
      'data', jsonb_build_object('type', 'near_destination', 'ride_id', r.id));
  end if;
  perform public.send_expo_push(v_msgs);
  return new;
end;
$$;
drop trigger if exists on_driver_near_destination on public.drivers;
create trigger on_driver_near_destination after update of lat, lng on public.drivers
for each row execute function public.notify_near_destination();
revoke all on function public.notify_near_destination() from public, anon, authenticated;

revoke all on function public.velo_cash_balance(uuid) from public, anon, authenticated;
revoke all on function public.unpaid_credit(uuid, timestamptz, timestamptz) from public, anon, authenticated;
revoke all on function public.apply_recovery(uuid, integer) from public, anon, authenticated;
revoke all on function public.give_velo_cash() from public, anon, authenticated;
revoke all on function public.block_ride_with_debt() from public, anon, authenticated;
revoke all on function public.report_unpaid(uuid) from public, anon;
revoke all on function public.dispute_unpaid(uuid, text) from public, anon;
revoke all on function public.admin_resolve_unpaid(uuid, boolean, text) from public, anon;
revoke all on function public.admin_add_velo_cash(uuid, integer, text, text) from public, anon;
revoke all on function public.my_velo_cash() from public, anon;
revoke all on function public.cancel_ride_v2(uuid, text) from public, anon;
grant execute on function public.report_unpaid(uuid) to authenticated;
grant execute on function public.dispute_unpaid(uuid, text) to authenticated;
grant execute on function public.admin_resolve_unpaid(uuid, boolean, text) to authenticated;
grant execute on function public.admin_add_velo_cash(uuid, integer, text, text) to authenticated;
grant execute on function public.my_velo_cash() to authenticated;
grant execute on function public.cancel_ride_v2(uuid, text) to authenticated;
