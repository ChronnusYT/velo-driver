-- =====================================================================
-- Velo 09 - Velo Carry e acerto semanal
-- Enquanto não há carteira digital (depende de CNPJ), o motorista recebe
-- o valor da corrida direto do passageiro (Pix ou dinheiro). Toda semana
-- o sistema fecha um ACERTO com a VELO:
--     saldo = Giro-Back − comissão − parcelas do Velo Carry
--   saldo positivo → a VELO paga o motorista
--   saldo negativo → o motorista paga a VELO
-- Regras do Velo Carry (editáveis no painel, em fare_settings):
--   * desconto semanal até carry_cap_pct % dos ganhos líquidos da semana
--   * só desconta se os ganhos líquidos passarem de carry_min_week_cents
--   * parcela que não coube passa para a semana seguinte (pode ser parcial)
--   * parcela adiada 2 vezes suspende o plano até ser paga
--   * carência conta a partir do primeiro pagamento
--   * plano mensal: cada mês vira 2 metades em 2 semanas seguidas
-- Requer Velo 07 e Velo 08. Não apaga nada.
-- =====================================================================

create or replace function public.week_start_of(p_ts timestamptz)
returns date
language sql stable set search_path = ''
as $$ select date_trunc('week', p_ts at time zone 'America/Fortaleza')::date $$;

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table if not exists public.carry_partners (
  id             uuid primary key default gen_random_uuid(),
  name           text not null check (length(trim(name)) > 1),
  category       text not null default 'outro'
                 check (category in ('oficina', 'lava_jato', 'locadora', 'loja', 'alimentacao', 'outro')),
  phone          text,
  address        text,
  commission_pct numeric(5,2) not null default 10 check (commission_pct between 0 and 50),
  active         boolean not null default true,
  created_at     timestamptz not null default now()
);

create table if not exists public.carry_plans (
  id           uuid primary key default gen_random_uuid(),
  partner_id   uuid not null references public.carry_partners (id),
  title        text not null check (length(trim(title)) > 1),
  description  text not null default '',
  price_cents  integer not null check (price_cents > 0),
  billing      text not null default 'one_time' check (billing in ('one_time', 'monthly')),
  installments integer not null default 1 check (installments between 1 and 12),
  grace_days   integer not null default 0 check (grace_days between 0 and 180),
  active       boolean not null default true,
  created_at   timestamptz not null default now()
);

create table if not exists public.carry_subscriptions (
  id             uuid primary key default gen_random_uuid(),
  driver_id      uuid not null references public.drivers (id),
  plan_id        uuid not null references public.carry_plans (id),
  status         text not null default 'active'
                 check (status in ('active', 'suspended', 'cancelled', 'finished')),
  -- cópia das condições no momento da adesão
  price_cents    integer not null,
  billing        text not null,
  installments   integer not null,
  grace_days     integer not null,
  commission_pct numeric(5,2) not null,
  benefits_from  date,
  next_cycle_on  date,
  created_at     timestamptz not null default now(),
  cancelled_at   timestamptz
);
create index if not exists carry_subs_driver_idx on public.carry_subscriptions (driver_id, created_at desc);
create unique index if not exists carry_subs_one_open_per_plan on public.carry_subscriptions (driver_id, plan_id)
  where status in ('active', 'suspended');

create table if not exists public.weekly_statements (
  id                 uuid primary key default gen_random_uuid(),
  driver_id          uuid not null references public.drivers (id),
  week_start         date not null,
  rides_count        integer not null default 0,
  gross_cents        integer not null default 0,
  commission_cents   integer not null default 0,
  giroback_cents     integer not null default 0,
  net_earnings_cents integer not null default 0,
  carry_cap_cents    integer not null default 0,
  carry_cents        integer not null default 0,
  balance_cents      integer not null default 0,
  status             text not null default 'open' check (status in ('open', 'settled')),
  created_at         timestamptz not null default now(),
  settled_at         timestamptz,
  settled_by         uuid references public.profiles (id),
  unique (driver_id, week_start)
);

create table if not exists public.carry_installments (
  id              uuid primary key default gen_random_uuid(),
  subscription_id uuid not null references public.carry_subscriptions (id),
  driver_id       uuid not null references public.drivers (id),
  amount_cents    integer not null check (amount_cents > 0),
  due_week        date not null,
  status          text not null default 'pending' check (status in ('pending', 'paid', 'cancelled')),
  deferrals       integer not null default 0,
  paid_at         timestamptz,
  statement_id    uuid references public.weekly_statements (id),
  created_at      timestamptz not null default now()
);
create index if not exists carry_inst_pending_idx on public.carry_installments (driver_id, due_week)
  where status = 'pending';

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.carry_partners      enable row level security;
alter table public.carry_plans         enable row level security;
alter table public.carry_subscriptions enable row level security;
alter table public.carry_installments  enable row level security;
alter table public.weekly_statements   enable row level security;

revoke all on public.carry_partners, public.carry_plans, public.carry_subscriptions,
              public.carry_installments, public.weekly_statements from anon, authenticated;
grant select on public.carry_partners, public.carry_plans, public.carry_subscriptions,
                public.carry_installments, public.weekly_statements to authenticated;

drop policy if exists carry_partners_select on public.carry_partners;
create policy carry_partners_select on public.carry_partners for select to authenticated
using ((select public.is_admin()) or (select public.is_approved_driver()));

drop policy if exists carry_plans_select on public.carry_plans;
create policy carry_plans_select on public.carry_plans for select to authenticated
using ((select public.is_admin()) or (select public.is_approved_driver()));

drop policy if exists carry_subs_select on public.carry_subscriptions;
create policy carry_subs_select on public.carry_subscriptions for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists carry_inst_select on public.carry_installments;
create policy carry_inst_select on public.carry_installments for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

drop policy if exists statements_select on public.weekly_statements;
create policy statements_select on public.weekly_statements for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

-- ---------------------------------------------------------------------
-- Painel: parceiros e planos
-- ---------------------------------------------------------------------
create or replace function public.admin_save_partner(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if v_id is null then
    insert into public.carry_partners (name, category, phone, address, commission_pct, active)
    values (trim(p ->> 'name'), coalesce(p ->> 'category', 'outro'), p ->> 'phone', p ->> 'address',
            coalesce((p ->> 'commission_pct')::numeric, 10), coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    update public.carry_partners set
      name           = coalesce(trim(p ->> 'name'), name),
      category       = coalesce(p ->> 'category', category),
      phone          = coalesce(p ->> 'phone', phone),
      address        = coalesce(p ->> 'address', address),
      commission_pct = coalesce((p ->> 'commission_pct')::numeric, commission_pct),
      active         = coalesce((p ->> 'active')::boolean, active)
    where id = v_id;
    if not found then raise exception 'Parceiro não encontrado'; end if;
  end if;
  return v_id;
end;
$$;

create or replace function public.admin_save_plan(p jsonb)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if v_id is null then
    insert into public.carry_plans (partner_id, title, description, price_cents, billing, installments, grace_days, active)
    values ((p ->> 'partner_id')::uuid, trim(p ->> 'title'), coalesce(p ->> 'description', ''),
            (p ->> 'price_cents')::integer, coalesce(p ->> 'billing', 'one_time'),
            coalesce((p ->> 'installments')::integer, 1), coalesce((p ->> 'grace_days')::integer, 0),
            coalesce((p ->> 'active')::boolean, true))
    returning id into v_id;
  else
    -- mudanças valem para novas adesões; quem já aderiu mantém as condições
    update public.carry_plans set
      title        = coalesce(trim(p ->> 'title'), title),
      description  = coalesce(p ->> 'description', description),
      price_cents  = coalesce((p ->> 'price_cents')::integer, price_cents),
      billing      = coalesce(p ->> 'billing', billing),
      installments = coalesce((p ->> 'installments')::integer, installments),
      grace_days   = coalesce((p ->> 'grace_days')::integer, grace_days),
      active       = coalesce((p ->> 'active')::boolean, active)
    where id = v_id;
    if not found then raise exception 'Plano não encontrado'; end if;
  end if;
  return v_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Motorista: aderir e cancelar
-- ---------------------------------------------------------------------
create or replace function public.subscribe_carry_plan(p_plan_id uuid)
returns public.carry_subscriptions
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  pl public.carry_plans;
  pa public.carry_partners;
  s public.carry_subscriptions;
  v_wk date := public.week_start_of(now());
  v_n integer;
  v_part integer;
  i integer;
begin
  if not public.is_approved_driver() then raise exception 'Apenas motoristas aprovados'; end if;
  select * into pl from public.carry_plans where id = p_plan_id;
  if not found or not pl.active then raise exception 'Plano indisponível'; end if;
  select * into pa from public.carry_partners where id = pl.partner_id;
  if not pa.active then raise exception 'Parceiro indisponível'; end if;
  if exists (select 1 from public.carry_subscriptions
              where driver_id = v_uid and plan_id = p_plan_id and status in ('active', 'suspended')) then
    raise exception 'Você já tem este plano';
  end if;

  v_n := case when pl.billing = 'monthly' then 2 else pl.installments end;
  insert into public.carry_subscriptions
    (driver_id, plan_id, price_cents, billing, installments, grace_days, commission_pct, next_cycle_on)
  values (v_uid, pl.id, pl.price_cents, pl.billing, v_n, pl.grace_days, pa.commission_pct,
          case when pl.billing = 'monthly' then public.week_start_of((v_wk + interval '1 month')::timestamp at time zone 'America/Fortaleza') end)
  returning * into s;

  -- parcelas semanais a partir desta semana; o resto da divisão vai na primeira
  v_part := pl.price_cents / v_n;
  for i in 0 .. v_n - 1 loop
    insert into public.carry_installments (subscription_id, driver_id, amount_cents, due_week)
    values (s.id, v_uid,
            v_part + case when i = 0 then pl.price_cents - v_part * v_n else 0 end,
            v_wk + 7 * i);
  end loop;
  return s;
end;
$$;

create or replace function public.cancel_carry_subscription(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.carry_subscriptions;
begin
  select * into s from public.carry_subscriptions where id = p_id for update;
  if not found or s.driver_id <> auth.uid() then raise exception 'Plano não encontrado'; end if;
  if s.status not in ('active', 'suspended') then raise exception 'Este plano já está encerrado'; end if;
  if s.billing <> 'monthly' then
    raise exception 'Serviço parcelado não pode ser cancelado pelo app. Fale com a equipe VELO.';
  end if;
  -- para as próximas mensalidades; o mês em curso continua devido
  update public.carry_subscriptions
     set status = 'cancelled', cancelled_at = now(), next_cycle_on = null
   where id = p_id;
end;
$$;

create or replace function public.admin_cancel_subscription(p_id uuid, p_drop_pending boolean default false)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.carry_subscriptions
     set status = 'cancelled', cancelled_at = now(), next_cycle_on = null
   where id = p_id and status in ('active', 'suspended');
  if p_drop_pending then
    update public.carry_installments set status = 'cancelled'
     where subscription_id = p_id and status = 'pending';
  end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Fechamento da semana (painel)
-- ---------------------------------------------------------------------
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
    v_cap := case when v_net >= st.carry_min_week_cents then floor(v_net * st.carry_cap_pct / 100)::integer else 0 end;
    v_used := 0;

    insert into public.weekly_statements
      (driver_id, week_start, rides_count, gross_cents, commission_cents, giroback_cents, net_earnings_cents, carry_cap_cents)
    values (v_drv, p_week, v_rides, v_gross, v_comm, v_gb, v_net, v_cap)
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
       set carry_cents = v_used, balance_cents = v_gb - v_comm - v_used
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

create or replace function public.admin_settle_statement(p_id uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.weekly_statements
     set status = 'settled', settled_at = now(), settled_by = auth.uid()
   where id = p_id and status = 'open';
end;
$$;

-- ---------------------------------------------------------------------
-- Motorista: prévia da semana em andamento
-- ---------------------------------------------------------------------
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
    'balance_estimate_cents', v_gb - v_comm - least(v_due, v_cap),
    'carry_cap_pct', st.carry_cap_pct,
    'carry_min_week_cents', st.carry_min_week_cents
  );
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke execute on function
  public.week_start_of(timestamptz),
  public.admin_save_partner(jsonb),
  public.admin_save_plan(jsonb),
  public.subscribe_carry_plan(uuid),
  public.cancel_carry_subscription(uuid),
  public.admin_cancel_subscription(uuid, boolean),
  public.close_week(date),
  public.admin_settle_statement(uuid),
  public.my_week_preview()
from public, anon;
grant execute on function
  public.week_start_of(timestamptz),
  public.admin_save_partner(jsonb),
  public.admin_save_plan(jsonb),
  public.subscribe_carry_plan(uuid),
  public.cancel_carry_subscription(uuid),
  public.admin_cancel_subscription(uuid, boolean),
  public.close_week(date),
  public.admin_settle_statement(uuid),
  public.my_week_preview()
to authenticated;
