-- Velo 25 - Chamadas (cartão completo e lista), preferências do motorista e saldo devedor
-- Pode rodar mais de uma vez. Só cria coisas novas: não altera nem apaga dados existentes.
--
-- 1) Lista de chamadas com nota e nº de corridas do passageiro e R$/km.
-- 2) Preferências do motorista: quais categorias quer receber, se aceita dinheiro
--    e "Definir meu destino" (só chamadas no caminho de um endereço, até 2 vezes por dia).
-- 3) Saldo devedor (o motorista NUNCA paga antes de trabalhar):
--    * a comissão das corridas vai para o acerto semanal, como já acontece;
--    * semana fechada e não acertada depois do prazo de tolerância vira "em atraso";
--    * o painel escolhe a regra: 'off' (não faz nada), 'warn' (só avisa, padrão)
--      ou 'block' (com atraso acima do limite, não aceita novas corridas até acertar).
--    A semana atual nunca bloqueia.

-- ------------------------------------------------------------------
-- Configurações
-- ------------------------------------------------------------------
alter table public.fare_settings add column if not exists debt_mode text not null default 'warn';
alter table public.fare_settings add column if not exists debt_limit_cents integer not null default 10000;
alter table public.fare_settings add column if not exists debt_grace_days integer not null default 3;
alter table public.fare_settings add column if not exists velo_pix_key text;
alter table public.fare_settings add column if not exists velo_pix_name text;
alter table public.fare_settings add column if not exists dest_daily_limit integer not null default 2;
do $$ begin
  alter table public.fare_settings add constraint fare_settings_debt_mode_chk check (debt_mode in ('off', 'warn', 'block'));
exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------------
-- Preferências do motorista
-- ------------------------------------------------------------------
alter table public.drivers add column if not exists pref_categories text[];          -- null = todas as liberadas
alter table public.drivers add column if not exists pref_accept_cash boolean not null default true;
alter table public.drivers add column if not exists dest_lat double precision;
alter table public.drivers add column if not exists dest_lng double precision;
alter table public.drivers add column if not exists dest_address text;
alter table public.drivers add column if not exists dest_until timestamptz;
alter table public.drivers add column if not exists dest_day date;
alter table public.drivers add column if not exists dest_uses integer not null default 0;
-- (sem grant de leitura direta: o app lê pelas funções abaixo)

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
    'destination', case when d.dest_until > now() then
                     jsonb_build_object('lat', d.dest_lat, 'lng', d.dest_lng, 'address', d.dest_address, 'until', d.dest_until)
                   end,
    'dest_left_today', greatest(fs.dest_daily_limit - case when d.dest_day = v_today then d.dest_uses else 0 end, 0),
    'dest_daily_limit', fs.dest_daily_limit
  );
end;
$$;

create or replace function public.set_ride_prefs(p_categories text[], p_accept_cash boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare d public.drivers;
begin
  select * into d from public.drivers where id = auth.uid();
  if not found then raise exception 'Apenas motoristas'; end if;
  if p_categories is null or cardinality(p_categories) = 0 then
    raise exception 'Escolha pelo menos um tipo de corrida';
  end if;
  if exists (select 1 from unnest(p_categories) c where not (c = any (d.categories))) then
    raise exception 'Categoria não liberada para o seu veículo';
  end if;
  update public.drivers
     set pref_categories = case when p_categories @> categories then null else p_categories end,
         pref_accept_cash = coalesce(p_accept_cash, true)
   where id = d.id;
end;
$$;

-- "Definir meu destino": vale por 2 horas, até N vezes por dia
create or replace function public.set_driver_destination(p_lat double precision, p_lng double precision, p_address text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  d public.drivers;
  fs public.fare_settings;
  v_today date := (now() at time zone 'America/Fortaleza')::date;
  v_uses integer;
begin
  select * into d from public.drivers where id = auth.uid() for update;
  if not found then raise exception 'Apenas motoristas'; end if;
  if p_lat is null or p_lng is null then raise exception 'Escolha um endereço'; end if;
  select * into fs from public.fare_settings where id = 1;
  v_uses := case when d.dest_day = v_today then d.dest_uses else 0 end;
  if v_uses >= fs.dest_daily_limit then
    raise exception 'Você já usou o destino % vezes hoje. Amanhã libera de novo.', fs.dest_daily_limit;
  end if;
  update public.drivers
     set dest_lat = p_lat, dest_lng = p_lng, dest_address = left(coalesce(p_address, ''), 200),
         dest_until = now() + interval '2 hours', dest_day = v_today, dest_uses = v_uses + 1
   where id = d.id;
end;
$$;

create or replace function public.clear_driver_destination()
returns void
language sql security definer set search_path = ''
as $$
  update public.drivers set dest_until = null where id = auth.uid();
$$;

-- ------------------------------------------------------------------
-- Saldo devedor
-- ------------------------------------------------------------------
create or replace function public.driver_debt(p_driver uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  fs public.fare_settings;
  v_from timestamptz := public.week_start_of(now())::timestamp at time zone 'America/Fortaleza';
  v_today date := (now() at time zone 'America/Fortaleza')::date;
  v_comm integer; v_gb integer; v_cur integer;
  v_overdue integer; v_open integer; v_oldest date;
begin
  select * into fs from public.fare_settings where id = 1;
  -- semana atual (estimativa): comissão − Giro-Back − corridas não pagas cobertas
  select coalesce(sum(commission_cents), 0), coalesce(sum(giroback_cents), 0)
    into v_comm, v_gb
    from public.rides
   where driver_id = p_driver and status = 'completed' and completed_at >= v_from and not is_test;
  v_cur := greatest(v_comm - v_gb - public.unpaid_credit(p_driver, v_from, now() + interval '1 day'), 0);
  -- semanas fechadas e não acertadas
  select coalesce(sum(-balance_cents), 0),
         coalesce(sum(-balance_cents) filter (where week_start + 7 + fs.debt_grace_days <= v_today), 0),
         min(week_start) filter (where week_start + 7 + fs.debt_grace_days <= v_today)
    into v_open, v_overdue, v_oldest
    from public.weekly_statements
   where driver_id = p_driver and status = 'open' and balance_cents < 0;
  return jsonb_build_object(
    'current_week_cents', v_cur,
    'closed_open_cents', v_open,
    'overdue_cents', v_overdue,
    'oldest_overdue_week', v_oldest,
    'mode', fs.debt_mode,
    'limit_cents', fs.debt_limit_cents,
    'grace_days', fs.debt_grace_days,
    'blocked', fs.debt_mode = 'block' and v_overdue > fs.debt_limit_cents,
    'warn', fs.debt_mode <> 'off' and v_overdue > 0,
    'pix_key', fs.velo_pix_key,
    'pix_name', fs.velo_pix_name
  );
end;
$$;
revoke execute on function public.driver_debt(uuid) from public, anon, authenticated;

create or replace function public.my_debt()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select public.driver_debt(auth.uid());
$$;

-- trava: com atraso acima do limite (modo 'block'), não aceita nova corrida
create or replace function public.block_accept_with_debt()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare v jsonb;
begin
  if new.status = 'accepted' and old.status = 'requested' and new.driver_id is not null then
    v := public.driver_debt(new.driver_id);
    if (v->>'blocked')::boolean then
      raise exception 'DEBITO_LIMITE: Você tem R$ % em atraso no acerto com a VELO. Acerte em Menu › Acerto com a VELO para voltar a aceitar corridas.',
        to_char(((v->>'overdue_cents')::integer) / 100.0, 'FM999G990D00');
    end if;
  end if;
  return new;
end;
$$;
revoke all on function public.block_accept_with_debt() from public, anon, authenticated;
drop trigger if exists before_accept_debt on public.rides;
create trigger before_accept_debt before update of status on public.rides
for each row execute function public.block_accept_with_debt();

-- ------------------------------------------------------------------
-- Lista de chamadas v5: nota/corridas do passageiro, R$/km, preferências e destino
-- ------------------------------------------------------------------
create or replace function public.list_open_rides_v5()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz,
  category text, category_name text, commission_cents integer, giroback_estimate_cents integer,
  surge_cents integer, stops jsonb,
  passenger_rating numeric, passenger_rides integer, per_km_cents integer, on_my_way boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.drivers;
  v_dest boolean;
  v_me_to_dest double precision;
begin
  select * into d from public.drivers dd where dd.id = auth.uid();
  if not found then return; end if;
  v_dest := d.dest_until > now() and d.dest_lat is not null;
  if v_dest and d.lat is not null then
    v_me_to_dest := public.haversine_km(d.lat, d.lng, d.dest_lat, d.dest_lng);
  end if;

  return query
  select v.id, v.origin_address, v.dest_address, v.origin_lat, v.origin_lng, v.dest_lat, v.dest_lng,
         v.distance_km, v.est_minutes, v.fare_cents, v.payment_method, v.pickup_km, v.created_at,
         v.category, v.category_name, v.commission_cents, v.giroback_estimate_cents, v.surge_cents, v.stops,
         p.rating_avg,
         (select count(*)::int from public.rides x where x.passenger_id = r.passenger_id and x.status = 'completed'),
         case when v.distance_km > 0 then round(v.fare_cents / v.distance_km)::int end,
         v_dest
    from public.list_open_rides_v4() v
    join public.rides r on r.id = v.id
    join public.profiles p on p.id = r.passenger_id
   where (d.pref_categories is null or v.category = any (d.pref_categories))
     and (d.pref_accept_cash or v.payment_method <> 'cash')
     -- destino: a corrida termina bem mais perto do meu destino (ou a até 2 km dele)
     and (not v_dest or v_me_to_dest is null
          or public.haversine_km(v.dest_lat, v.dest_lng, d.dest_lat, d.dest_lng) <= greatest(v_me_to_dest * 0.6, 2))
   order by v.pickup_km asc;
end;
$$;

-- ------------------------------------------------------------------
-- Painel
-- ------------------------------------------------------------------
create or replace function public.admin_set_debt_rules(p_mode text, p_limit_cents integer, p_grace_days integer,
                                                       p_pix_key text default null, p_pix_name text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_mode not in ('off', 'warn', 'block') then raise exception 'Regra inválida'; end if;
  if coalesce(p_limit_cents, -1) < 0 or coalesce(p_grace_days, -1) not between 0 and 30 then
    raise exception 'Valores inválidos';
  end if;
  update public.fare_settings
     set debt_mode = p_mode, debt_limit_cents = p_limit_cents, debt_grace_days = p_grace_days,
         velo_pix_key = nullif(trim(coalesce(p_pix_key, '')), ''),
         velo_pix_name = nullif(trim(coalesce(p_pix_name, '')), '')
   where id = 1;
end;
$$;

create or replace function public.admin_driver_debts()
returns table (driver_id uuid, name text, phone text, current_week_cents integer,
               closed_open_cents integer, overdue_cents integer, blocked boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select x.id, x.full_name, x.phone,
           (x.j->>'current_week_cents')::int, (x.j->>'closed_open_cents')::int,
           (x.j->>'overdue_cents')::int, (x.j->>'blocked')::boolean
      from (select dd.id, p.full_name, p.phone, public.driver_debt(dd.id) j
              from public.drivers dd join public.profiles p on p.id = dd.id
             where dd.status = 'approved') x
     where (x.j->>'current_week_cents')::int > 0 or (x.j->>'closed_open_cents')::int > 0
     order by (x.j->>'overdue_cents')::int desc, (x.j->>'closed_open_cents')::int desc;
end;
$$;

revoke execute on function public.my_ride_prefs() from public, anon;
revoke execute on function public.set_ride_prefs(text[], boolean) from public, anon;
revoke execute on function public.set_driver_destination(double precision, double precision, text) from public, anon;
revoke execute on function public.clear_driver_destination() from public, anon;
revoke execute on function public.my_debt() from public, anon;
revoke execute on function public.list_open_rides_v5() from public, anon;
revoke execute on function public.admin_set_debt_rules(text, integer, integer, text, text) from public, anon;
revoke execute on function public.admin_driver_debts() from public, anon;
grant execute on function public.my_ride_prefs() to authenticated;
grant execute on function public.set_ride_prefs(text[], boolean) to authenticated;
grant execute on function public.set_driver_destination(double precision, double precision, text) to authenticated;
grant execute on function public.clear_driver_destination() to authenticated;
grant execute on function public.my_debt() to authenticated;
grant execute on function public.list_open_rides_v5() to authenticated;
grant execute on function public.admin_set_debt_rules(text, integer, integer, text, text) to authenticated;
grant execute on function public.admin_driver_debts() to authenticated;

-- ------------------------------------------------------------------
-- Aviso "Nova corrida" no celular respeita as preferências (tipos e dinheiro)
-- Ajusta a função atual no lugar (mantém as outras mudanças já feitas nela).
-- ------------------------------------------------------------------
do $do$
declare d text;
begin
  select pg_get_functiondef('public.notify_ride_change()'::regprocedure) into d;
  if position('pref_accept_cash' in d) = 0 and position('and new.category = any (d.categories)' in d) > 0 then
    d := replace(d, 'and new.category = any (d.categories)',
      'and new.category = any (coalesce(d.pref_categories, d.categories)) and (d.pref_accept_cash or new.payment_method <> ''cash'')');
    execute d;
  end if;
end
$do$;
