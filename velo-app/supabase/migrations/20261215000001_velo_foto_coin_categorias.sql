-- Velo 37 - Foto de perfil aprovada, Velo Coin, cadastro PF/MEI e novas categorias
-- Pode rodar mais de uma vez. Só acrescenta: não apaga dados existentes.
--
-- 1) Foto de perfil (motorista e passageiro) só aparece depois de aprovada no painel.
-- 2) Velo Coin no lugar do cashback: 1 Velo Coin = R$ 0,01. A corrida rende
--    pontos (mesmo % de antes) e o passageiro pode pagar parte da corrida com eles.
--    O motorista recebe o valor dos coins no acerto semanal (não perde nada).
-- 3) Motorista parceiro como Pessoa Física ou MEI (com CNPJ).
-- 4) Novas categorias: Conforto, XL, Pet, Entrega Moto e Entrega Carro.

-- ==================================================================
-- 1) Foto de perfil com aprovação
-- ==================================================================
alter table public.profiles add column if not exists photo_path text;
alter table public.profiles add column if not exists photo_pending_path text;
alter table public.profiles add column if not exists photo_status text not null default 'none';
alter table public.profiles add column if not exists photo_note text;
alter table public.profiles add column if not exists photo_updated_at timestamptz;
do $$ begin
  alter table public.profiles add constraint profiles_photo_status_chk
    check (photo_status in ('none', 'pending', 'approved', 'rejected'));
exception when duplicate_object then null; end $$;
-- (sem grant de leitura direta: o app usa as funções abaixo)

do $do$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('avatars', 'avatars', false, 3145728, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
  execute 'drop policy if exists avatars_insert on storage.objects';
  execute 'drop policy if exists avatars_select on storage.objects';
  -- envia só na própria pasta (<id>/arquivo)
  execute $p$create policy avatars_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'avatars' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  -- vê: as próprias fotos, o admin vê todas, e qualquer usuário logado vê fotos já aprovadas
  execute $p$create policy avatars_select on storage.objects for select to authenticated
    using (bucket_id = 'avatars' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or (select public.is_admin())
      or exists (select 1 from public.profiles pr where pr.photo_path = name)))$p$;
end
$do$;

create or replace function public.submit_profile_photo(p_path text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if coalesce(p_path, '') = '' or split_part(p_path, '/', 1) <> v_uid::text then
    raise exception 'Foto inválida';
  end if;
  update public.profiles
     set photo_pending_path = p_path, photo_status = 'pending', photo_note = null, photo_updated_at = now()
   where id = v_uid;
end;
$$;

create or replace function public.my_profile_photo()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('status', p.photo_status, 'approved_path', p.photo_path,
                            'pending_path', p.photo_pending_path, 'note', p.photo_note)
    from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.admin_pending_photos()
returns table (user_id uuid, name text, role text, phone text, pending_path text, current_path text, sent_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select p.id, p.full_name, p.role::text, p.phone, p.photo_pending_path, p.photo_path, p.photo_updated_at
      from public.profiles p
     where p.photo_status = 'pending' and p.photo_pending_path is not null
     order by p.photo_updated_at;
end;
$$;

create or replace function public.admin_review_photo(p_user uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_token text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if not exists (select 1 from public.profiles where id = p_user and photo_status = 'pending') then
    raise exception 'Não há foto aguardando para este usuário';
  end if;
  if p_approve then
    update public.profiles
       set photo_path = photo_pending_path, photo_pending_path = null, photo_status = 'approved',
           photo_note = null, photo_updated_at = now()
     where id = p_user;
  else
    if v_note is null then raise exception 'Diga o motivo da recusa (aparece para o usuário)'; end if;
    update public.profiles
       set photo_pending_path = null, photo_status = 'rejected', photo_note = left(v_note, 140), photo_updated_at = now()
     where id = p_user;
  end if;
  select push_token into v_token from public.profiles where id = p_user;
  if v_token is not null and to_regprocedure('public.send_expo_push(jsonb)') is not null then
    begin
      perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
        'to', v_token,
        'title', case when p_approve then 'Foto de perfil aprovada' else 'Foto de perfil recusada' end,
        'body', case when p_approve then 'Sua foto já aparece no app VELO.'
                     else coalesce(left(v_note, 120), 'Envie outra foto pelo Menu.') end,
        'sound', 'default', 'channelId', 'corridas',
        'data', jsonb_build_object('type', 'photo'))));
    exception when others then null;
    end;
  end if;
end;
$$;

-- ==================================================================
-- 2) Velo Coin
-- ==================================================================
alter table public.fare_settings add column if not exists coin_max_pct integer not null default 50;
do $$ begin
  alter table public.fare_settings add constraint fare_settings_coin_max_chk check (coin_max_pct between 0 and 100);
exception when duplicate_object then null; end $$;
alter table public.rides add column if not exists coin_used_cents integer not null default 0;

-- novos tipos de lançamento no extrato
alter table public.velo_cash_ledger drop constraint if exists velo_cash_ledger_kind_check;
alter table public.velo_cash_ledger add constraint velo_cash_ledger_kind_check
  check (kind in ('cashback', 'unpaid_charge', 'debt_payment', 'refund', 'admin', 'coin_payment', 'coin_refund'));

-- pontos da corrida (mesma regra do cashback, agora com o nome Velo Coin)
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
      values (new.passenger_id, new.id, v_amt, 'cashback', 'Velo Coin da corrida')
      on conflict do nothing;
      if v_bal < 0 then perform public.apply_recovery(new.passenger_id, least(v_amt, -v_bal)); end if;
    end if;
  end if;
  return new;
end;
$$;

-- passageiro usa Velo Coin numa corrida que acabou de pedir (até coin_max_pct da tarifa)
create or replace function public.use_velo_coin(p_ride_id uuid)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_bal integer;
  v_max integer;
  v_amt integer;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.passenger_id is distinct from v_uid then raise exception 'Corrida não encontrada'; end if;
  if r.status not in ('requested', 'accepted', 'arriving') then raise exception 'Só dá para usar Velo Coin antes de a viagem começar'; end if;
  if r.coin_used_cents > 0 then return r.coin_used_cents; end if;
  v_bal := public.velo_cash_balance(v_uid);
  if v_bal <= 0 then raise exception 'Você ainda não tem Velo Coin'; end if;
  select floor(r.fare_cents * coin_max_pct / 100.0)::integer into v_max from public.fare_settings where id = 1;
  v_amt := least(v_bal, coalesce(v_max, 0));
  if v_amt <= 0 then raise exception 'O pagamento com Velo Coin está desligado no momento'; end if;
  insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
  values (v_uid, r.id, -v_amt, 'coin_payment', 'Velo Coin usado na corrida');
  update public.rides set coin_used_cents = v_amt where id = r.id;
  return v_amt;
end;
$$;

-- corrida cancelada: devolve os coins usados
create or replace function public.refund_velo_coin()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status is distinct from 'cancelled' and new.coin_used_cents > 0 then
    insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
    values (new.passenger_id, new.id, new.coin_used_cents, 'coin_refund', 'Velo Coin devolvido (corrida cancelada)');
    new.coin_used_cents := 0;
  end if;
  return new;
end;
$$;
revoke all on function public.refund_velo_coin() from public, anon, authenticated;
drop trigger if exists before_ride_cancel_coin on public.rides;
create trigger before_ride_cancel_coin before update of status on public.rides
for each row execute function public.refund_velo_coin();

-- crédito do motorista no acerto: calotes cobertos (como antes) + Velo Coin usado pelos passageiros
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
    + (select coalesce(sum(coin_used_cents), 0)
         from public.rides
        where driver_id = p_driver and status = 'completed' and not is_test
          and completed_at >= p_from and completed_at < p_to)
  )::integer;
$$;
revoke all on function public.unpaid_credit(uuid, timestamptz, timestamptz) from public, anon, authenticated;

-- chamadas com o valor pago em Velo Coin (o motorista vê quanto recebe em dinheiro/Pix)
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
   order by v.pickup_km asc;
$$;

create or replace function public.admin_set_coin_rules(p_earn_pct numeric, p_max_pct integer)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_earn_pct is null or p_earn_pct < 0 or p_earn_pct > 20 then raise exception 'Pontos por corrida: de 0 a 20%%'; end if;
  if p_max_pct is null or p_max_pct < 0 or p_max_pct > 100 then raise exception 'Uso máximo: de 0 a 100%%'; end if;
  update public.fare_settings set velo_cash_pct = p_earn_pct, coin_max_pct = p_max_pct where id = 1;
end;
$$;

-- ==================================================================
-- 3) Motorista parceiro: Pessoa Física ou MEI
-- ==================================================================
alter table public.drivers add column if not exists person_type text not null default 'pf';
alter table public.drivers add column if not exists cnpj text;
alter table public.drivers add column if not exists business_name text;
do $$ begin
  alter table public.drivers add constraint drivers_person_type_chk check (person_type in ('pf', 'mei'));
exception when duplicate_object then null; end $$;

create or replace function public.valid_cnpj(p text)
returns boolean
language plpgsql immutable set search_path = ''
as $$
declare
  d text := regexp_replace(coalesce(p, ''), '\D', '', 'g');
  w1 int[] := array[5,4,3,2,9,8,7,6,5,4,3,2];
  w2 int[] := array[6,5,4,3,2,9,8,7,6,5,4,3,2];
  s int; r int; i int;
begin
  if length(d) <> 14 or d ~ '^(\d)\1{13}$' then return false; end if;
  s := 0; for i in 1..12 loop s := s + substr(d, i, 1)::int * w1[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  if r <> substr(d, 13, 1)::int then return false; end if;
  s := 0; for i in 1..13 loop s := s + substr(d, i, 1)::int * w2[i]; end loop;
  r := s % 11; r := case when r < 2 then 0 else 11 - r end;
  return r = substr(d, 14, 1)::int;
end;
$$;

create or replace function public.set_driver_business(p_type text, p_cnpj text default null, p_name text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g');
begin
  if not exists (select 1 from public.drivers where id = auth.uid()) then raise exception 'Apenas motoristas'; end if;
  if p_type not in ('pf', 'mei') then raise exception 'Escolha Pessoa Física ou MEI'; end if;
  if p_type = 'mei' then
    if not public.valid_cnpj(v_cnpj) then raise exception 'CNPJ inválido. Confira os 14 números.'; end if;
    if coalesce(trim(p_name), '') = '' then raise exception 'Informe o nome da empresa (razão social do MEI)'; end if;
  end if;
  update public.drivers
     set person_type = p_type,
         cnpj = case when p_type = 'mei' then v_cnpj end,
         business_name = case when p_type = 'mei' then left(trim(p_name), 120) end
   where id = auth.uid();
end;
$$;

create or replace function public.my_driver_business()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('person_type', d.person_type, 'cnpj', d.cnpj, 'business_name', d.business_name)
    from public.drivers d where d.id = auth.uid();
$$;

create or replace function public.admin_driver_business()
returns table (driver_id uuid, person_type text, cnpj text, business_name text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query select d.id, d.person_type, d.cnpj, d.business_name from public.drivers d;
end;
$$;

-- painel: categorias que cada motorista atende (para editar na ficha do motorista)
create or replace function public.admin_driver_categories()
returns table (driver_id uuid, categories text[])
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query select d.id, d.categories from public.drivers d;
end;
$$;

-- ==================================================================
-- 4) Novas categorias (o painel define quais motoristas atendem cada uma)
-- ==================================================================
insert into public.ride_categories (code, name, description, multiplier, min_fare_cents, active, sort) values
  ('conforto',      'VELO Conforto',      'Carros mais espaçosos e com ar-condicionado',         1.25, 1000, true, 4),
  ('xl',            'VELO XL',            'Até 6 passageiros, para grupos e bagagem',            1.45, 1400, true, 5),
  ('pet',           'VELO Pet',           'Leve seu pet com você (em caixa ou com guia)',        1.20, 1000, true, 6),
  ('entrega_moto',  'VELO Entrega Moto',  'Entregas rápidas de pacotes pequenos (até 10 kg)',  0.65,  600, true, 7),
  ('entrega_carro', 'VELO Entrega Carro', 'Entregas de pacotes maiores (até 30 kg)',            1.00,  900, true, 8)
on conflict (code) do nothing;

-- ==================================================================
-- 5) Corrida ativa com a foto aprovada de motorista e passageiro
--    (mesmo conteúdo do Velo 35 + photo_path)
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
        'vehicle', (select jsonb_build_object('plate', ve.plate, 'model', ve.model, 'color', ve.color)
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
revoke execute on function public.submit_profile_photo(text) from public, anon;
revoke execute on function public.my_profile_photo() from public, anon;
revoke execute on function public.admin_pending_photos() from public, anon;
revoke execute on function public.admin_review_photo(uuid, boolean, text) from public, anon;
revoke execute on function public.use_velo_coin(uuid) from public, anon;
revoke execute on function public.list_open_rides_v6() from public, anon;
revoke execute on function public.admin_set_coin_rules(numeric, integer) from public, anon;
revoke execute on function public.set_driver_business(text, text, text) from public, anon;
revoke execute on function public.my_driver_business() from public, anon;
revoke execute on function public.admin_driver_business() from public, anon;
revoke execute on function public.admin_driver_categories() from public, anon;
grant execute on function public.submit_profile_photo(text) to authenticated;
grant execute on function public.my_profile_photo() to authenticated;
grant execute on function public.admin_pending_photos() to authenticated;
grant execute on function public.admin_review_photo(uuid, boolean, text) to authenticated;
grant execute on function public.use_velo_coin(uuid) to authenticated;
grant execute on function public.list_open_rides_v6() to authenticated;
grant execute on function public.admin_set_coin_rules(numeric, integer) to authenticated;
grant execute on function public.set_driver_business(text, text, text) to authenticated;
grant execute on function public.my_driver_business() to authenticated;
grant execute on function public.admin_driver_business() to authenticated;
grant execute on function public.admin_driver_categories() to authenticated;
