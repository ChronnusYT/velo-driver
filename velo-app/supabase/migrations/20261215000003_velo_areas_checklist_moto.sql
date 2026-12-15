-- Velo 40 - Áreas bloqueadas, checklist da moto e tentativas da selfie
-- Pode rodar mais de uma vez. Só acrescenta: não apaga dados.
--
-- 1) O motorista escolhe locais onde não quer receber corridas (embarque ou
--    destino dentro da área não aparecem para ele nem tocam o aviso).
-- 2) Motorista de moto (categorias Moto ou Entrega Moto ligadas) só fica
--    online depois de marcar capacete, calça e sapato/bota no dia.
-- 3) Selfie do dia: depois de uma recusa ele pode tirar outra; na 3ª recusa
--    no mesmo dia fica bloqueado até o dia seguinte.

-- ==================================================================
-- 1) Áreas bloqueadas
-- ==================================================================
create table if not exists public.driver_blocked_areas (
  id         uuid primary key default gen_random_uuid(),
  driver_id  uuid not null references public.drivers (id) on delete cascade,
  name       text not null check (length(name) between 1 and 80),
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  radius_m   integer not null default 1000 check (radius_m between 200 and 10000),
  created_at timestamptz not null default now()
);
create index if not exists driver_blocked_areas_driver_idx on public.driver_blocked_areas (driver_id);
alter table public.driver_blocked_areas enable row level security;
revoke all on public.driver_blocked_areas from anon, authenticated;
-- (sem acesso direto: o app usa as funções abaixo)

create or replace function public.ride_in_blocked_area(
  p_driver uuid, p_olat double precision, p_olng double precision, p_dlat double precision, p_dlng double precision)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.driver_blocked_areas a
     where a.driver_id = p_driver
       and (public.haversine_km(a.lat, a.lng, p_olat, p_olng) * 1000 <= a.radius_m
         or public.haversine_km(a.lat, a.lng, p_dlat, p_dlng) * 1000 <= a.radius_m));
$$;
revoke all on function public.ride_in_blocked_area(uuid, double precision, double precision, double precision, double precision) from public, anon, authenticated;

create or replace function public.my_blocked_areas()
returns table (id uuid, name text, lat double precision, lng double precision, radius_m integer)
language sql stable security definer set search_path = ''
as $$
  select a.id, a.name, a.lat, a.lng, a.radius_m from public.driver_blocked_areas a
   where a.driver_id = auth.uid() order by a.created_at;
$$;

create or replace function public.add_blocked_area(p_name text, p_lat double precision, p_lng double precision, p_radius_m integer)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.drivers where id = auth.uid()) then raise exception 'Apenas motoristas'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Dê um nome para a área'; end if;
  if p_radius_m is null or p_radius_m not between 200 and 10000 then raise exception 'Tamanho da área: de 200 m a 10 km'; end if;
  if (select count(*) from public.driver_blocked_areas where driver_id = auth.uid()) >= 20 then
    raise exception 'Limite de 20 áreas. Remova uma para adicionar outra';
  end if;
  insert into public.driver_blocked_areas (driver_id, name, lat, lng, radius_m)
  values (auth.uid(), left(trim(p_name), 80), p_lat, p_lng, p_radius_m)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.remove_blocked_area(p_id uuid)
returns void
language sql security definer set search_path = ''
as $$
  delete from public.driver_blocked_areas where id = p_id and driver_id = auth.uid();
$$;

-- ofertas: sem cartão para quem não tem maquininha (Velo 39) e sem áreas bloqueadas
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
   where (v.payment_method <> 'card'
          or exists (select 1 from public.drivers d where d.id = auth.uid() and d.pref_accept_card))
     and not public.ride_in_blocked_area(auth.uid(), v.origin_lat, v.origin_lng, v.dest_lat, v.dest_lng)
   order by v.pickup_km asc;
$$;

-- aviso "Nova corrida" no celular também respeita as áreas bloqueadas
do $do$
declare d text;
begin
  if to_regprocedure('public.notify_ride_change()') is null then return; end if;
  d := pg_get_functiondef('public.notify_ride_change()'::regprocedure);
  if position('ride_in_blocked_area' in d) = 0
     and position('(d.pref_accept_card or new.payment_method <> ''card'')' in d) > 0 then
    d := replace(d, '(d.pref_accept_card or new.payment_method <> ''card'')',
      '(d.pref_accept_card or new.payment_method <> ''card'') and not public.ride_in_blocked_area(d.id, new.origin_lat, new.origin_lng, new.dest_lat, new.dest_lng)');
    execute d;
  end if;
end
$do$;

-- ==================================================================
-- 2) Checklist de segurança da moto
-- ==================================================================
create table if not exists public.moto_safety_checks (
  id         uuid primary key default gen_random_uuid(),
  driver_id  uuid not null references public.drivers (id) on delete cascade,
  day        date not null,
  helmet     boolean not null,
  pants      boolean not null,
  shoes      boolean not null,
  created_at timestamptz not null default now(),
  unique (driver_id, day)
);
alter table public.moto_safety_checks enable row level security;
revoke all on public.moto_safety_checks from anon, authenticated;

create or replace function public.driver_rides_moto(p_driver uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select coalesce(coalesce(d.pref_categories, d.categories) && array['moto', 'entrega_moto'], false)
    from public.drivers d where d.id = p_driver;
$$;
revoke all on function public.driver_rides_moto(uuid) from public, anon, authenticated;

create or replace function public.submit_moto_checklist(p_helmet boolean, p_pants boolean, p_shoes boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not exists (select 1 from public.drivers where id = auth.uid()) then raise exception 'Apenas motoristas'; end if;
  if not (coalesce(p_helmet, false) and coalesce(p_pants, false) and coalesce(p_shoes, false)) then
    raise exception 'Confirme capacete, calça e sapato ou bota para ficar online';
  end if;
  insert into public.moto_safety_checks (driver_id, day, helmet, pants, shoes)
  values (auth.uid(), public.velo_today(), true, true, true)
  on conflict (driver_id, day) do update set helmet = true, pants = true, shoes = true, created_at = now();
end;
$$;

-- situação de hoje: precisa do checklist? já fez?
create or replace function public.my_moto_check()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'required', public.driver_rides_moto(auth.uid()),
    'done', exists (select 1 from public.moto_safety_checks c
                     where c.driver_id = auth.uid() and c.day = public.velo_today()));
$$;

create or replace function public.enforce_moto_checklist()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not new.is_online or coalesce(old.is_online, false) then return new; end if;
  if public.driver_rides_moto(new.id)
     and not exists (select 1 from public.moto_safety_checks c where c.driver_id = new.id and c.day = public.velo_today()) then
    raise exception 'CHECKLIST_MOTO: confirme capacete, calça e sapato ou bota para ficar online';
  end if;
  return new;
end;
$$;
revoke all on function public.enforce_moto_checklist() from public, anon, authenticated;
drop trigger if exists before_driver_online_moto on public.drivers;
create trigger before_driver_online_moto
  before update of is_online on public.drivers
  for each row execute function public.enforce_moto_checklist();

-- ==================================================================
-- 3) Selfie do dia: tentativas e bloqueio na 3ª recusa
-- ==================================================================
alter table public.driver_daily_checks add column if not exists attempts integer not null default 1;

create or replace function public.my_daily_check()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'mode', (select s.daily_selfie_mode from public.fare_settings s where s.id = 1),
    'status', c.status,
    'note', c.note,
    'attempts', coalesce(c.attempts, 0),
    'blocked', coalesce(c.status = 'rejected' and c.attempts >= 3, false))
    from (select 1) one
    left join public.driver_daily_checks c on c.driver_id = auth.uid() and c.day = public.velo_today();
$$;

create or replace function public.submit_daily_selfie(p_file_path text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  c public.driver_daily_checks;
begin
  if not exists (select 1 from public.drivers where id = v_uid and status = 'approved') then
    raise exception 'Só motorista aprovado faz a selfie do dia';
  end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> v_uid::text then
    raise exception 'Arquivo inválido';
  end if;
  select * into c from public.driver_daily_checks where driver_id = v_uid and day = public.velo_today();
  if found and c.status = 'rejected' and c.attempts >= 3 then
    raise exception 'SELFIE_BLOQUEADA: 3 selfies recusadas hoje. Por segurança, tente de novo amanhã ou fale com a VELO';
  end if;
  insert into public.driver_daily_checks (driver_id, day, file_path, status, attempts)
  values (v_uid, public.velo_today(), left(p_file_path, 300), 'pending', 1)
  on conflict (driver_id, day) do update
     set file_path = excluded.file_path, status = 'pending', note = null,
         created_at = now(), reviewed_at = null,
         attempts = public.driver_daily_checks.attempts
                    + case when public.driver_daily_checks.status = 'rejected' then 1 else 0 end
   where public.driver_daily_checks.status <> 'approved';
  return public.my_daily_check();
end;
$$;

create or replace function public.enforce_daily_selfie()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_mode text;
  c public.driver_daily_checks;
begin
  if not new.is_online or coalesce(old.is_online, false) then return new; end if;
  select s.daily_selfie_mode into v_mode from public.fare_settings s where s.id = 1;
  if coalesce(v_mode, 'off') = 'off' then return new; end if;
  select * into c from public.driver_daily_checks
   where driver_id = new.id and day = public.velo_today();
  if not found then
    raise exception 'SELFIE_DO_DIA: tire a selfie do dia para ficar online';
  elsif c.status = 'rejected' and c.attempts >= 3 then
    raise exception 'SELFIE_BLOQUEADA: 3 selfies recusadas hoje. Por segurança, tente de novo amanhã ou fale com a VELO';
  elsif c.status = 'rejected' then
    raise exception 'SELFIE_RECUSADA: a selfie de hoje foi recusada. Tire outra';
  elsif v_mode = 'approve_first' and c.status <> 'approved' then
    raise exception 'SELFIE_EM_ANALISE: aguarde a equipe VELO validar sua selfie de hoje';
  end if;
  return new;
end;
$$;

-- ==================================================================
-- Permissões
-- ==================================================================
revoke execute on function public.my_blocked_areas() from public, anon;
revoke execute on function public.add_blocked_area(text, double precision, double precision, integer) from public, anon;
revoke execute on function public.remove_blocked_area(uuid) from public, anon;
revoke execute on function public.submit_moto_checklist(boolean, boolean, boolean) from public, anon;
revoke execute on function public.my_moto_check() from public, anon;
revoke execute on function public.list_open_rides_v6() from public, anon;
grant execute on function public.my_blocked_areas() to authenticated;
grant execute on function public.add_blocked_area(text, double precision, double precision, integer) to authenticated;
grant execute on function public.remove_blocked_area(uuid) to authenticated;
grant execute on function public.submit_moto_checklist(boolean, boolean, boolean) to authenticated;
grant execute on function public.my_moto_check() to authenticated;
grant execute on function public.list_open_rides_v6() to authenticated;
