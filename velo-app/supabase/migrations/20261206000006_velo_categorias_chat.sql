-- =====================================================================
-- Velo 11 - Categorias, carros próximos, mapa de calor, chat e compartilhar
-- * Categorias VELO Carro, VELO Premium e VELO Moto, cada uma com preço
--   próprio (multiplicador e mínima). Moto começa desligada: o painel liga.
-- * Motorista atende as categorias que o painel liberar (padrão: Carro).
-- * Passageiro vê os carros livres por perto e o tempo de chegada antes
--   de pedir. Motorista vê destino, categoria e quanto recebe na oferta.
-- * Mapa de calor: onde mais se pediu corrida neste horário (7 dias).
-- * Chat da corrida, sem mostrar telefone; aviso por notificação.
-- * Link para a família acompanhar a corrida em tempo real.
-- Requer Velo 01 a 09. Não apaga nada. Pode rodar mais de uma vez.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Categorias
-- ---------------------------------------------------------------------
create table if not exists public.ride_categories (
  code           text primary key check (code ~ '^[a-z_]{2,20}$'),
  name           text not null,
  description    text not null default '',
  multiplier     numeric(4,2) not null default 1 check (multiplier between 0.3 and 5),
  min_fare_cents integer not null default 700 check (min_fare_cents >= 0),
  active         boolean not null default true,
  sort           integer not null default 0
);

insert into public.ride_categories (code, name, description, multiplier, min_fare_cents, active, sort) values
  ('carro',   'VELO Carro',   'Carros do dia a dia, preço justo', 1.00, 700,  true,  1),
  ('premium', 'VELO Premium', 'Carros mais novos e motoristas nota alta', 1.50, 1200, true,  2),
  ('moto',    'VELO Moto',    'Mais rápido no trânsito, para 1 pessoa', 0.70, 500,  true,  3)
on conflict (code) do nothing;

alter table public.ride_categories enable row level security;
revoke all on public.ride_categories from anon, authenticated;
grant select on public.ride_categories to authenticated;
drop policy if exists categories_select on public.ride_categories;
create policy categories_select on public.ride_categories for select to authenticated using (true);

alter table public.drivers add column if not exists categories text[] not null default '{carro}';
alter table public.rides add column if not exists category text not null default 'carro'
  references public.ride_categories (code);
alter table public.rides add column if not exists share_token uuid unique;

-- painel: liga/desliga e ajusta preço de cada categoria
create or replace function public.admin_update_category(
  p_code text, p_multiplier numeric, p_min_fare_cents integer, p_active boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.ride_categories
     set multiplier = p_multiplier, min_fare_cents = p_min_fare_cents, active = p_active
   where code = p_code;
  if not found then raise exception 'Categoria não encontrada'; end if;
end;
$$;

-- painel: quais categorias cada motorista atende
create or replace function public.admin_set_driver_categories(p_driver_id uuid, p_categories text[])
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_categories is null or cardinality(p_categories) = 0 then
    raise exception 'Escolha ao menos uma categoria';
  end if;
  if exists (select 1 from unnest(p_categories) c
              where not exists (select 1 from public.ride_categories rc where rc.code = c)) then
    raise exception 'Categoria inválida';
  end if;
  update public.drivers set categories = p_categories where id = p_driver_id;
  if not found then raise exception 'Motorista não encontrado'; end if;
end;
$$;

-- ---------------------------------------------------------------------
-- Preço por categoria + tempo de chegada do motorista mais próximo
-- ---------------------------------------------------------------------
create or replace function public.estimate_fares(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  s public.fare_settings;
  v_km numeric;
  v_min integer;
  v_raw integer;
begin
  select * into s from public.fare_settings where id = 1;
  v_km  := round((public.haversine_km(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng) * 1.3)::numeric, 2);
  v_min := greatest(1, ceil(v_km / 25.0 * 60))::integer;
  v_raw := s.base_fare_cents + round(v_km * s.per_km_cents)::integer + v_min * s.per_min_cents;

  return query
  select c.code, c.name, c.description, c.active,
         greatest(c.min_fare_cents, s.min_fare_cents, round(v_raw * c.multiplier)::integer),
         v_km, v_min,
         coalesce(n.cnt, 0)::integer,
         case when n.km is null then null
              else greatest(1, ceil(n.km * 1.3 / 25.0 * 60))::integer end
    from public.ride_categories c
    left join lateral (
      select count(*) as cnt,
             min(public.haversine_km(d.lat, d.lng, p_origin_lat, p_origin_lng)) as km
        from public.drivers d
       where d.status = 'approved' and d.is_online and d.lat is not null
         and d.location_updated_at > now() - interval '5 minutes'
         and c.code = any (d.categories)
         and public.haversine_km(d.lat, d.lng, p_origin_lat, p_origin_lng) <= s.search_radius_km
         and not exists (select 1 from public.rides r
                          where r.driver_id = d.id and r.status in ('accepted', 'arriving', 'in_progress'))
    ) n on true
   order by c.sort;
end;
$$;

create or replace function public.request_ride_v2(
  p_origin_lat double precision, p_origin_lng double precision, p_origin_address text,
  p_dest_lat   double precision, p_dest_lng   double precision, p_dest_address   text,
  p_payment_method text default 'cash',
  p_category text default 'carro')
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  e record;
  s public.fare_settings;
  r public.rides;
begin
  if v_uid is null then raise exception 'Faça login para pedir corrida'; end if;
  if p_payment_method not in ('cash', 'pix') then raise exception 'Forma de pagamento inválida'; end if;
  if p_origin_lat not between -90 and 90 or p_dest_lat not between -90 and 90
     or p_origin_lng not between -180 and 180 or p_dest_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  if exists (select 1 from public.rides where passenger_id = v_uid
             and status in ('requested', 'accepted', 'arriving', 'in_progress')) then
    raise exception 'Você já tem uma corrida em andamento';
  end if;

  select * into e from public.estimate_fares(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng) f
   where f.category = p_category;
  if not found then raise exception 'Categoria inválida'; end if;
  if not e.active then raise exception 'Esta categoria ainda não está disponível'; end if;
  if e.distance_km < 0.3 then raise exception 'Destino muito próximo da origem'; end if;
  if e.distance_km > 150 then raise exception 'Destino fora da área atendida'; end if;

  select * into s from public.fare_settings where id = 1;

  insert into public.rides (passenger_id, origin_lat, origin_lng, origin_address,
                            dest_lat, dest_lng, dest_address,
                            distance_km, est_minutes, fare_cents, commission_cents,
                            payment_method, category)
  values (v_uid, p_origin_lat, p_origin_lng, left(coalesce(p_origin_address, ''), 300),
          p_dest_lat, p_dest_lng, left(coalesce(p_dest_address, ''), 300),
          e.distance_km, e.est_minutes, e.fare_cents,
          round(e.fare_cents * s.commission_pct / 100)::integer,
          p_payment_method, p_category)
  returning * into r;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- Ofertas para o motorista: só das categorias dele, com quanto ele recebe
-- ---------------------------------------------------------------------
create or replace function public.list_open_rides_v2()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz,
  category text, category_name text, commission_cents integer, giroback_estimate_cents integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.drivers;
  fs public.fare_settings;
begin
  select * into d from public.drivers dd where dd.id = auth.uid();
  if not found or d.status <> 'approved' or not d.is_online or d.lat is null then
    return;
  end if;
  select * into fs from public.fare_settings f where f.id = 1;

  return query
  select r.id, r.origin_address, r.dest_address,
         r.origin_lat, r.origin_lng, r.dest_lat, r.dest_lng,
         r.distance_km, r.est_minutes, r.fare_cents, r.payment_method,
         round(public.haversine_km(d.lat, d.lng, r.origin_lat, r.origin_lng)::numeric, 2),
         r.created_at,
         r.category, c.name, r.commission_cents,
         (round(r.distance_km * fs.giroback_per_km_cents) + r.est_minutes * fs.giroback_per_min_cents)::integer
    from public.rides r
    join public.ride_categories c on c.code = r.category
   where r.status = 'requested'
     and r.created_at > now() - interval '15 minutes'
     and r.category = any (d.categories)
     and public.haversine_km(d.lat, d.lng, r.origin_lat, r.origin_lng) <= fs.search_radius_km
   order by 12 asc
   limit 20;
end;
$$;

-- aceite: agora confere se o motorista atende a categoria da corrida
create or replace function public.accept_ride(p_ride_id uuid)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
begin
  if not exists (select 1 from public.drivers
                 where id = v_uid and status = 'approved' and is_online) then
    raise exception 'Fique online (e aprovado) para aceitar corridas';
  end if;
  if exists (select 1 from public.rides where driver_id = v_uid
             and status in ('accepted', 'arriving', 'in_progress')) then
    raise exception 'Você já tem uma corrida em andamento';
  end if;

  update public.rides
     set driver_id = v_uid, status = 'accepted', accepted_at = now()
   where id = p_ride_id and status = 'requested'
     and category = any ((select dd.categories from public.drivers dd where dd.id = v_uid)::text[])
  returning * into r;

  if not found then raise exception 'Corrida não está mais disponível'; end if;
  return r;
end;
$$;

-- aviso de nova corrida: só para motoristas da categoria
create or replace function public.notify_ride_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_radius numeric;
  v_msgs jsonb;
  v_driver text;
  v_vehicle text;
  v_token text;
  v_cat text;
begin
  if new.status = 'requested'
     and (tg_op = 'INSERT' or old.status is distinct from 'requested') then
    select fs.search_radius_km into v_radius from public.fare_settings fs where fs.id = 1;
    select c.name into v_cat from public.ride_categories c where c.code = new.category;

    select coalesce(jsonb_agg(jsonb_build_object(
             'to', t.push_token,
             'title', coalesce(v_cat, 'Nova corrida') || ' · R$ ' || replace(to_char(new.fare_cents / 100.0, 'FM999990.00'), '.', ','),
             'body', 'Embarque a ' || replace(to_char(t.km, 'FM990.0'), '.', ',') || ' km: '
                     || coalesce(nullif(split_part(new.origin_address, ',', 1), ''), 'local no mapa')
                     || ' → ' || coalesce(nullif(split_part(new.dest_address, ',', 1), ''), 'destino no mapa'),
             'sound', 'default',
             'priority', 'high',
             'channelId', 'corridas',
             'ttl', 60,
             'data', jsonb_build_object('type', 'new_ride', 'rideId', new.id)
           )), '[]'::jsonb)
      into v_msgs
      from (
        select p.push_token,
               public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng) as km
          from public.drivers d
          join public.profiles p on p.id = d.id
         where d.status = 'approved'
           and d.is_online
           and d.lat is not null
           and d.location_updated_at > now() - interval '10 minutes'
           and p.push_token is not null
           and new.category = any (d.categories)
           and not exists (select 1 from public.rides r
                            where r.driver_id = d.id
                              and r.status in ('accepted', 'arriving', 'in_progress'))
           and public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng) <= v_radius
         order by 2
         limit 100
      ) t;

    perform public.send_expo_push(v_msgs);

  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status = 'requested' then
    select p.full_name, ve.model || ' ' || ve.color || ' · ' || ve.plate
      into v_driver, v_vehicle
      from public.profiles p
      left join public.vehicles ve on ve.driver_id = p.id
     where p.id = new.driver_id;

    select push_token into v_token from public.profiles where id = new.passenger_id;

    if v_token is not null then
      perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
        'to', v_token,
        'title', coalesce(v_driver, 'Seu motorista') || ' aceitou sua corrida',
        'body', coalesce(v_vehicle, 'Acompanhe pelo app'),
        'sound', 'default',
        'priority', 'high',
        'channelId', 'corridas',
        'data', jsonb_build_object('type', 'ride_accepted', 'rideId', new.id)
      )));
    end if;
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------
-- Carros livres por perto (mapa do passageiro). Sem nome nem placa;
-- posição arredondada (~10 m).
-- ---------------------------------------------------------------------
create or replace function public.nearby_drivers(p_lat double precision, p_lng double precision)
returns table (lat double precision, lng double precision, category text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  return query
  select round(d.lat::numeric, 4)::double precision,
         round(d.lng::numeric, 4)::double precision,
         case when 'premium' = any (d.categories) then 'premium'
              when 'carro' = any (d.categories) then 'carro'
              else d.categories[1] end
    from public.drivers d
   where d.status = 'approved' and d.is_online and d.lat is not null
     and d.id <> auth.uid()
     and d.location_updated_at > now() - interval '5 minutes'
     and public.haversine_km(d.lat, d.lng, p_lat, p_lng) <= 5
     and not exists (select 1 from public.rides r
                      where r.driver_id = d.id and r.status in ('accepted', 'arriving', 'in_progress'))
   order by public.haversine_km(d.lat, d.lng, p_lat, p_lng)
   limit 20;
end;
$$;

-- ---------------------------------------------------------------------
-- Mapa de calor para o motorista: pedidos dos últimos 7 dias neste
-- horário (± 1 h) e das últimas 2 h, em quadras de ~500 m.
-- ---------------------------------------------------------------------
create or replace function public.demand_heat()
returns table (lat double precision, lng double precision, weight integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_hour integer := extract(hour from now() at time zone 'America/Fortaleza')::integer;
begin
  if not public.is_approved_driver() and not public.is_admin() then
    raise exception 'Apenas motoristas aprovados';
  end if;
  return query
  select (round(r.origin_lat / 0.005) * 0.005)::double precision,
         (round(r.origin_lng / 0.005) * 0.005)::double precision,
         count(*)::integer
    from public.rides r
   where r.created_at > now() - interval '7 days'
     and (r.created_at > now() - interval '2 hours'
          or abs(extract(hour from r.created_at at time zone 'America/Fortaleza') - v_hour) <= 1)
   group by 1, 2
   order by 3 desc
   limit 60;
end;
$$;

-- ---------------------------------------------------------------------
-- Chat da corrida
-- ---------------------------------------------------------------------
create table if not exists public.ride_messages (
  id         uuid primary key default gen_random_uuid(),
  ride_id    uuid not null references public.rides (id),
  sender_id  uuid not null references public.profiles (id),
  body       text not null check (length(trim(body)) between 1 and 500),
  created_at timestamptz not null default now()
);
create index if not exists ride_messages_ride_idx on public.ride_messages (ride_id, created_at);

alter table public.ride_messages enable row level security;
revoke all on public.ride_messages from anon, authenticated;
grant select on public.ride_messages to authenticated;
drop policy if exists ride_messages_select on public.ride_messages;
create policy ride_messages_select on public.ride_messages for select to authenticated
using (
  exists (select 1 from public.rides r
           where r.id = ride_id
             and (r.passenger_id = (select auth.uid()) or r.driver_id = (select auth.uid())))
  or (select public.is_admin())
);

create or replace function public.send_ride_message(p_ride_id uuid, p_body text)
returns public.ride_messages
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  m public.ride_messages;
begin
  select * into r from public.rides where id = p_ride_id;
  if not found or (r.passenger_id <> v_uid and r.driver_id is distinct from v_uid) then
    raise exception 'Corrida não encontrada';
  end if;
  if r.status not in ('accepted', 'arriving', 'in_progress') then
    raise exception 'O chat só funciona durante a corrida';
  end if;
  if coalesce(length(trim(p_body)), 0) = 0 then raise exception 'Mensagem vazia'; end if;
  if (select count(*) from public.ride_messages
       where sender_id = v_uid and created_at > now() - interval '30 seconds') >= 10 then
    raise exception 'Muitas mensagens seguidas. Aguarde alguns segundos.';
  end if;
  insert into public.ride_messages (ride_id, sender_id, body)
  values (p_ride_id, v_uid, left(trim(p_body), 500))
  returning * into m;
  return m;
end;
$$;

-- avisa o outro lado da corrida
create or replace function public.notify_ride_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  r public.rides;
  v_to uuid;
  v_token text;
  v_name text;
begin
  select * into r from public.rides where id = new.ride_id;
  v_to := case when new.sender_id = r.passenger_id then r.driver_id else r.passenger_id end;
  select push_token into v_token from public.profiles where id = v_to;
  select split_part(full_name, ' ', 1) into v_name from public.profiles where id = new.sender_id;
  if v_token is not null then
    perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
      'to', v_token,
      'title', 'Mensagem de ' || coalesce(nullif(v_name, ''), 'sua corrida'),
      'body', left(new.body, 120),
      'sound', 'default',
      'priority', 'high',
      'channelId', 'corridas',
      'data', jsonb_build_object('type', 'chat', 'rideId', new.ride_id)
    )));
  end if;
  return new;
end;
$$;

drop trigger if exists on_ride_message_notify on public.ride_messages;
create trigger on_ride_message_notify
  after insert on public.ride_messages
  for each row execute function public.notify_ride_message();

do $$
begin
  alter publication supabase_realtime add table public.ride_messages;
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------
-- Compartilhar a corrida com a família
-- ---------------------------------------------------------------------
create or replace function public.create_share_link(p_ride_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_token uuid;
begin
  update public.rides
     set share_token = coalesce(share_token, gen_random_uuid())
   where id = p_ride_id
     and passenger_id = auth.uid()
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
  returning share_token into v_token;
  if v_token is null then raise exception 'Só dá para compartilhar uma corrida em andamento'; end if;
  return v_token;
end;
$$;

-- leitura pública pelo link (sem login): sem telefone, sem nome completo
create or replace function public.get_shared_ride(p_token uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  r public.rides;
begin
  if p_token is null then return null; end if;
  select * into r from public.rides where share_token = p_token;
  if not found then return null; end if;
  if r.status in ('completed', 'cancelled') then
    if coalesce(r.completed_at, r.cancelled_at, r.created_at) < now() - interval '2 hours' then
      return null;
    end if;
    return jsonb_build_object('status', r.status);
  end if;
  return jsonb_build_object(
    'status', r.status,
    'origin', split_part(r.origin_address, ',', 1),
    'destination', split_part(r.dest_address, ',', 1),
    'dest_lat', r.dest_lat, 'dest_lng', r.dest_lng,
    'origin_lat', r.origin_lat, 'origin_lng', r.origin_lng,
    'driver', (
      select jsonb_build_object(
        'first_name', split_part(p.full_name, ' ', 1),
        'lat', d.lat, 'lng', d.lng, 'updated_at', d.location_updated_at,
        'vehicle', (select jsonb_build_object('model', ve.model, 'color', ve.color, 'plate', ve.plate)
                      from public.vehicles ve where ve.driver_id = d.id))
        from public.drivers d join public.profiles p on p.id = d.id
       where d.id = r.driver_id));
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões
-- ---------------------------------------------------------------------
revoke execute on function public.notify_ride_message() from public, anon, authenticated;
revoke execute on function public.notify_ride_change() from public, anon, authenticated;

revoke execute on function
  public.admin_update_category(text, numeric, integer, boolean),
  public.admin_set_driver_categories(uuid, text[]),
  public.estimate_fares(double precision, double precision, double precision, double precision),
  public.request_ride_v2(double precision, double precision, text, double precision, double precision, text, text, text),
  public.list_open_rides_v2(),
  public.nearby_drivers(double precision, double precision),
  public.demand_heat(),
  public.send_ride_message(uuid, text),
  public.create_share_link(uuid),
  public.get_shared_ride(uuid)
from public, anon;

grant execute on function
  public.admin_update_category(text, numeric, integer, boolean),
  public.admin_set_driver_categories(uuid, text[]),
  public.estimate_fares(double precision, double precision, double precision, double precision),
  public.request_ride_v2(double precision, double precision, text, double precision, double precision, text, text, text),
  public.list_open_rides_v2(),
  public.nearby_drivers(double precision, double precision),
  public.demand_heat(),
  public.send_ride_message(uuid, text),
  public.create_share_link(uuid),
  public.get_shared_ride(uuid)
to authenticated;

-- o link da família abre sem login
grant execute on function public.get_shared_ride(uuid) to anon;
