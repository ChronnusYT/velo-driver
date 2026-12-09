-- =====================================================================
-- VELO — schema do piloto (passageiro + motorista + admin)
-- Regras principais:
--   * Toda mudança de estado de corrida acontece via funções (RPC) no
--     servidor. O app NÃO pode inserir/alterar corridas diretamente.
--   * RLS ligado em todas as tabelas.
--   * Motorista só recebe corridas depois de aprovado pelo admin.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Tabelas
-- ---------------------------------------------------------------------
create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  full_name   text not null default '',
  phone       text,
  role        text not null default 'passenger'
              check (role in ('passenger', 'driver', 'admin')),
  created_at  timestamptz not null default now()
);

create table public.drivers (
  id                   uuid primary key references public.profiles (id) on delete cascade,
  status               text not null default 'pending'
                       check (status in ('pending', 'approved', 'blocked')),
  cnh_number           text,
  cnh_has_ear          boolean not null default false,
  is_online            boolean not null default false,
  lat                  double precision,
  lng                  double precision,
  location_updated_at  timestamptz,
  rating_avg           numeric(3,2) not null default 5.00,
  rating_count         integer not null default 0,
  created_at           timestamptz not null default now()
);

create table public.vehicles (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null unique references public.drivers (id) on delete cascade,
  plate       text not null,
  model       text not null,
  color       text not null,
  year        integer check (year between 1990 and 2100),
  created_at  timestamptz not null default now()
);

create table public.fare_settings (
  id               integer primary key default 1 check (id = 1),
  base_fare_cents  integer not null,
  per_km_cents     integer not null,
  per_min_cents    integer not null,
  min_fare_cents   integer not null,
  commission_pct   numeric(5,2) not null,
  search_radius_km numeric(5,2) not null default 5,
  updated_at       timestamptz not null default now()
);

-- Valores oficiais do piloto (comissão 15%, mínima carro R$ 8,00)
insert into public.fare_settings
  (base_fare_cents, per_km_cents, per_min_cents, min_fare_cents, commission_pct, search_radius_km)
values (400, 160, 25, 800, 15.00, 5);

create table public.rides (
  id               uuid primary key default gen_random_uuid(),
  passenger_id     uuid not null references public.profiles (id),
  driver_id        uuid references public.drivers (id),
  status           text not null default 'requested'
                   check (status in ('requested', 'accepted', 'arriving',
                                     'in_progress', 'completed', 'cancelled')),
  origin_lat       double precision not null,
  origin_lng       double precision not null,
  origin_address   text not null default '',
  dest_lat         double precision not null,
  dest_lng         double precision not null,
  dest_address     text not null default '',
  distance_km      numeric(8,2) not null,
  est_minutes      integer not null,
  fare_cents       integer not null,
  commission_cents integer not null,
  payment_method   text not null default 'cash'
                   check (payment_method in ('cash', 'pix')),
  cancel_reason    text,
  cancelled_by     uuid references public.profiles (id),
  created_at       timestamptz not null default now(),
  accepted_at      timestamptz,
  started_at       timestamptz,
  completed_at     timestamptz,
  cancelled_at     timestamptz
);

create index rides_passenger_idx on public.rides (passenger_id, created_at desc);
create index rides_driver_idx    on public.rides (driver_id, created_at desc);
create index rides_open_idx      on public.rides (created_at) where status = 'requested';
create index drivers_online_idx  on public.drivers (is_online) where is_online and status = 'approved';

-- Uma corrida ativa por passageiro e por motorista (garantido no banco)
create unique index rides_one_active_per_passenger on public.rides (passenger_id)
  where status in ('requested', 'accepted', 'arriving', 'in_progress');
create unique index rides_one_active_per_driver on public.rides (driver_id)
  where status in ('accepted', 'arriving', 'in_progress');

create table public.ride_ratings (
  id          uuid primary key default gen_random_uuid(),
  ride_id     uuid not null references public.rides (id) on delete cascade,
  rater_id    uuid not null references public.profiles (id),
  ratee_id    uuid not null references public.profiles (id),
  stars       integer not null check (stars between 1 and 5),
  comment     text,
  created_at  timestamptz not null default now(),
  unique (ride_id, rater_id)
);

-- ---------------------------------------------------------------------
-- Funções auxiliares
-- ---------------------------------------------------------------------
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.profiles
                 where id = (select auth.uid()) and role = 'admin');
$$;


-- Checagens usadas pelas policies (security definer evita recursão de RLS)
create or replace function public.is_approved_driver()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.drivers
                 where id = (select auth.uid()) and status = 'approved');
$$;

create or replace function public.shares_ride_with(p_other uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.rides r
    where (r.passenger_id = (select auth.uid()) and r.driver_id = p_other)
       or (r.driver_id = (select auth.uid()) and r.passenger_id = p_other));
$$;

create or replace function public.is_passenger_of_driver(p_driver uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.rides r
    where r.driver_id = p_driver
      and r.passenger_id = (select auth.uid())
      and r.status in ('accepted', 'arriving', 'in_progress', 'completed'));
$$;

create or replace function public.haversine_km(
  lat1 double precision, lng1 double precision,
  lat2 double precision, lng2 double precision)
returns double precision
language sql immutable set search_path = ''
as $$
  select 6371 * 2 * asin(sqrt(
      power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2))
    * power(sin(radians(lng2 - lng1) / 2), 2)));
$$;

-- Cria perfil automaticamente no cadastro.
-- Só aceita 'passenger' ou 'driver' vindos do app (nunca 'admin').
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_role text := coalesce(new.raw_user_meta_data ->> 'role', 'passenger');
begin
  if v_role not in ('passenger', 'driver') then
    v_role := 'passenger';
  end if;

  insert into public.profiles (id, full_name, phone, role)
  values (new.id,
          coalesce(new.raw_user_meta_data ->> 'full_name', ''),
          new.raw_user_meta_data ->> 'phone',
          v_role);

  if v_role = 'driver' then
    insert into public.drivers (id) values (new.id);
  end if;
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------
alter table public.profiles      enable row level security;
alter table public.drivers       enable row level security;
alter table public.vehicles      enable row level security;
alter table public.fare_settings enable row level security;
alter table public.rides         enable row level security;
alter table public.ride_ratings  enable row level security;

-- Nada para anônimos
revoke all on public.profiles, public.drivers, public.vehicles,
              public.fare_settings, public.rides, public.ride_ratings
  from anon;

-- Autenticados: só leitura direta. Escrita só via RPC
-- (exceto nome/telefone do próprio perfil).
revoke all on public.profiles, public.drivers, public.vehicles,
              public.fare_settings, public.rides, public.ride_ratings
  from authenticated;
grant select on public.profiles, public.drivers, public.vehicles,
                public.fare_settings, public.rides, public.ride_ratings
  to authenticated;
grant update (full_name, phone) on public.profiles to authenticated;

-- profiles: o próprio, quem está numa corrida com você, ou admin
create policy profiles_select on public.profiles for select to authenticated
using (
  id = (select auth.uid())
  or (select public.is_admin())
  or public.shares_ride_with(id)
);
create policy profiles_update_own on public.profiles for update to authenticated
using (id = (select auth.uid())) with check (id = (select auth.uid()));

-- drivers: o próprio, passageiro com corrida ativa com ele, ou admin
create policy drivers_select on public.drivers for select to authenticated
using (
  id = (select auth.uid())
  or (select public.is_admin())
  or public.is_passenger_of_driver(id)
);

-- vehicles: mesmo critério
create policy vehicles_select on public.vehicles for select to authenticated
using (
  driver_id = (select auth.uid())
  or (select public.is_admin())
  or public.is_passenger_of_driver(driver_id)
);

create policy fare_settings_select on public.fare_settings for select to authenticated
using (true);

-- rides: participantes, admin, ou motorista aprovado vendo corridas abertas
create policy rides_select on public.rides for select to authenticated
using (
  passenger_id = (select auth.uid())
  or driver_id = (select auth.uid())
  or (select public.is_admin())
  or (status = 'requested' and (select public.is_approved_driver()))
);

create policy ratings_select on public.ride_ratings for select to authenticated
using (rater_id = (select auth.uid()) or ratee_id = (select auth.uid())
       or (select public.is_admin()));

-- ---------------------------------------------------------------------
-- RPCs — tarifa
-- ---------------------------------------------------------------------
create or replace function public.estimate_fare(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision)
returns table (distance_km numeric, est_minutes integer, fare_cents integer)
language plpgsql stable security definer set search_path = ''
as $$
declare
  s public.fare_settings;
  v_km numeric;
  v_min integer;
  v_fare integer;
begin
  select * into s from public.fare_settings where id = 1;
  -- distância em linha reta x 1,3 (fator de ruas); 25 km/h de média urbana
  v_km  := round((public.haversine_km(p_origin_lat, p_origin_lng,
                                      p_dest_lat, p_dest_lng) * 1.3)::numeric, 2);
  v_min := greatest(1, ceil(v_km / 25.0 * 60))::integer;
  v_fare := greatest(s.min_fare_cents,
                     s.base_fare_cents
                     + round(v_km * s.per_km_cents)::integer
                     + v_min * s.per_min_cents);
  return query select v_km, v_min, v_fare;
end;
$$;

-- ---------------------------------------------------------------------
-- RPCs — passageiro
-- ---------------------------------------------------------------------
create or replace function public.request_ride(
  p_origin_lat double precision, p_origin_lng double precision, p_origin_address text,
  p_dest_lat   double precision, p_dest_lng   double precision, p_dest_address   text,
  p_payment_method text default 'cash')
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
  if p_payment_method not in ('cash', 'pix') then
    raise exception 'Forma de pagamento inválida';
  end if;
  if p_origin_lat not between -90 and 90 or p_dest_lat not between -90 and 90
     or p_origin_lng not between -180 and 180 or p_dest_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  if exists (select 1 from public.rides where passenger_id = v_uid
             and status in ('requested', 'accepted', 'arriving', 'in_progress')) then
    raise exception 'Você já tem uma corrida em andamento';
  end if;

  select * into e from public.estimate_fare(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng);
  if e.distance_km < 0.3 then raise exception 'Destino muito próximo da origem'; end if;
  if e.distance_km > 150 then raise exception 'Destino fora da área atendida'; end if;

  select * into s from public.fare_settings where id = 1;

  insert into public.rides (passenger_id, origin_lat, origin_lng, origin_address,
                            dest_lat, dest_lng, dest_address,
                            distance_km, est_minutes, fare_cents, commission_cents,
                            payment_method)
  values (v_uid, p_origin_lat, p_origin_lng, left(coalesce(p_origin_address, ''), 300),
          p_dest_lat, p_dest_lng, left(coalesce(p_dest_address, ''), 300),
          e.distance_km, e.est_minutes, e.fare_cents,
          round(e.fare_cents * s.commission_pct / 100)::integer,
          p_payment_method)
  returning * into r;
  return r;
end;
$$;

create or replace function public.cancel_ride(p_ride_id uuid, p_reason text default null)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found then raise exception 'Corrida não encontrada'; end if;

  if r.passenger_id = v_uid then
    if r.status not in ('requested', 'accepted', 'arriving') then
      raise exception 'Esta corrida não pode mais ser cancelada';
    end if;
    update public.rides
       set status = 'cancelled', cancelled_at = now(), cancelled_by = v_uid,
           cancel_reason = left(p_reason, 300)
     where id = p_ride_id returning * into r;

  elsif r.driver_id = v_uid then
    -- motorista desiste: a corrida volta para a fila
    if r.status not in ('accepted', 'arriving') then
      raise exception 'Esta corrida não pode mais ser cancelada';
    end if;
    update public.rides
       set status = 'requested', driver_id = null, accepted_at = null
     where id = p_ride_id returning * into r;
  else
    raise exception 'Sem permissão para esta corrida';
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- RPCs — motorista
-- ---------------------------------------------------------------------
create or replace function public.submit_driver_profile(
  p_cnh_number text, p_cnh_has_ear boolean,
  p_plate text, p_model text, p_color text, p_year integer)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if not exists (select 1 from public.drivers where id = v_uid) then
    raise exception 'Conta não é de motorista';
  end if;
  update public.drivers
     set cnh_number = left(p_cnh_number, 20), cnh_has_ear = coalesce(p_cnh_has_ear, false)
   where id = v_uid;
  insert into public.vehicles (driver_id, plate, model, color, year)
  values (v_uid, upper(left(p_plate, 10)), left(p_model, 60), left(p_color, 30), p_year)
  on conflict (driver_id) do update
     set plate = excluded.plate, model = excluded.model,
         color = excluded.color, year = excluded.year;
end;
$$;

create or replace function public.set_driver_online(
  p_online boolean, p_lat double precision default null, p_lng double precision default null)
returns public.drivers
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  d public.drivers;
begin
  select * into d from public.drivers where id = v_uid;
  if not found then raise exception 'Conta não é de motorista'; end if;
  if p_online and d.status <> 'approved' then
    raise exception 'Seu cadastro ainda não foi aprovado';
  end if;
  if p_online and not exists (select 1 from public.vehicles where driver_id = v_uid) then
    raise exception 'Cadastre seu veículo antes de ficar online';
  end if;
  update public.drivers
     set is_online = p_online,
         lat = coalesce(p_lat, lat), lng = coalesce(p_lng, lng),
         location_updated_at = case when p_lat is not null then now() else location_updated_at end
   where id = v_uid returning * into d;
  return d;
end;
$$;

create or replace function public.update_driver_location(
  p_lat double precision, p_lng double precision)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  update public.drivers
     set lat = p_lat, lng = p_lng, location_updated_at = now()
   where id = auth.uid();
end;
$$;

-- Corridas abertas perto do motorista (últimos 15 min, dentro do raio)
create or replace function public.list_open_rides()
returns table (
  id uuid, origin_address text, dest_address text,
  origin_lat double precision, origin_lng double precision,
  dest_lat double precision, dest_lng double precision,
  distance_km numeric, est_minutes integer, fare_cents integer,
  payment_method text, pickup_km numeric, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
declare
  d public.drivers;
  v_radius numeric;
begin
  select * into d from public.drivers dd where dd.id = auth.uid();
  if not found or d.status <> 'approved' or not d.is_online or d.lat is null then
    return;
  end if;
  select fs.search_radius_km into v_radius from public.fare_settings fs where fs.id = 1;

  return query
  select r.id, r.origin_address, r.dest_address,
         r.origin_lat, r.origin_lng, r.dest_lat, r.dest_lng,
         r.distance_km, r.est_minutes, r.fare_cents, r.payment_method,
         round(public.haversine_km(d.lat, d.lng, r.origin_lat, r.origin_lng)::numeric, 2),
         r.created_at
    from public.rides r
   where r.status = 'requested'
     and r.created_at > now() - interval '15 minutes'
     and public.haversine_km(d.lat, d.lng, r.origin_lat, r.origin_lng) <= v_radius
   order by 12 asc
   limit 20;
end;
$$;

-- Aceite atômico: só um motorista consegue pegar a corrida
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
  returning * into r;

  if not found then raise exception 'Corrida não está mais disponível'; end if;
  return r;
end;
$$;

-- Avanço de status pelo motorista: accepted -> arriving -> in_progress -> completed
create or replace function public.advance_ride(p_ride_id uuid)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.driver_id is distinct from v_uid then
    raise exception 'Sem permissão para esta corrida';
  end if;

  if r.status = 'accepted' then
    update public.rides set status = 'arriving' where id = p_ride_id returning * into r;
  elsif r.status = 'arriving' then
    update public.rides set status = 'in_progress', started_at = now()
     where id = p_ride_id returning * into r;
  elsif r.status = 'in_progress' then
    update public.rides set status = 'completed', completed_at = now()
     where id = p_ride_id returning * into r;
  else
    raise exception 'Status atual não permite avançar';
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------
-- RPCs — comuns
-- ---------------------------------------------------------------------
create or replace function public.rate_ride(p_ride_id uuid, p_stars integer, p_comment text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_ratee uuid;
begin
  select * into r from public.rides where id = p_ride_id;
  if not found or r.status <> 'completed' then
    raise exception 'Só é possível avaliar corridas concluídas';
  end if;
  if v_uid = r.passenger_id then v_ratee := r.driver_id;
  elsif v_uid = r.driver_id then v_ratee := r.passenger_id;
  else raise exception 'Sem permissão para esta corrida';
  end if;

  insert into public.ride_ratings (ride_id, rater_id, ratee_id, stars, comment)
  values (p_ride_id, v_uid, v_ratee, p_stars, left(p_comment, 500));

  if v_ratee = r.driver_id then
    update public.drivers d
       set rating_count = d.rating_count + 1,
           rating_avg = round(((d.rating_avg * d.rating_count) + p_stars)
                              / (d.rating_count + 1), 2)
     where d.id = v_ratee;
  end if;
end;
$$;

-- Corrida ativa do usuário + dados da outra parte (para a tela de acompanhamento)
create or replace function public.get_active_ride()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v jsonb;
begin
  select * into r from public.rides
   where (passenger_id = v_uid or driver_id = v_uid)
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
   order by created_at desc limit 1;
  if not found then return null; end if;

  v := to_jsonb(r);
  if r.driver_id is not null then
    v := v || jsonb_build_object('driver', (
      select jsonb_build_object(
        'name', p.full_name, 'phone', p.phone,
        'lat', d.lat, 'lng', d.lng, 'rating', d.rating_avg,
        'vehicle', (select jsonb_build_object('plate', ve.plate, 'model', ve.model, 'color', ve.color)
                      from public.vehicles ve where ve.driver_id = d.id))
      from public.drivers d join public.profiles p on p.id = d.id
      where d.id = r.driver_id));
  end if;
  v := v || jsonb_build_object('passenger', (
    select jsonb_build_object('name', p.full_name, 'phone', p.phone)
      from public.profiles p where p.id = r.passenger_id));
  return v;
end;
$$;

-- ---------------------------------------------------------------------
-- RPCs — admin
-- ---------------------------------------------------------------------
create or replace function public.admin_set_driver_status(p_driver_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_status not in ('pending', 'approved', 'blocked') then
    raise exception 'Status inválido';
  end if;
  update public.drivers
     set status = p_status,
         is_online = case when p_status = 'approved' then is_online else false end
   where id = p_driver_id;
end;
$$;

-- ---------------------------------------------------------------------
-- Permissões das funções: só usuários logados
-- ---------------------------------------------------------------------
revoke execute on all functions in schema public from public, anon;
grant execute on function
  public.estimate_fare(double precision, double precision, double precision, double precision),
  public.request_ride(double precision, double precision, text, double precision, double precision, text, text),
  public.cancel_ride(uuid, text),
  public.submit_driver_profile(text, boolean, text, text, text, integer),
  public.set_driver_online(boolean, double precision, double precision),
  public.update_driver_location(double precision, double precision),
  public.list_open_rides(),
  public.accept_ride(uuid),
  public.advance_ride(uuid),
  public.rate_ride(uuid, integer, text),
  public.get_active_ride(),
  public.admin_set_driver_status(uuid, text)
to authenticated;
-- usado internamente pelas policies
grant execute on function public.is_admin(), public.is_approved_driver(),
  public.shares_ride_with(uuid), public.is_passenger_of_driver(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- Realtime: app recebe mudanças de corridas e posição do motorista
-- ---------------------------------------------------------------------
alter publication supabase_realtime add table public.rides;
alter publication supabase_realtime add table public.drivers;
