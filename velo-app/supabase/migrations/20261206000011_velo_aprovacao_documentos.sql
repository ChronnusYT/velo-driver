-- Velo 16 - Aprovação do motorista só com documentos
-- Precisa do Velo 12 (tabela driver_documents). Pode rodar mais de uma vez.
--
-- Regra: um motorista novo só pode ser aprovado depois de enviar CNH, documento
-- do veículo (CRLV) e foto de perfil. Ao aprovar o motorista, esses documentos
-- que estavam "em análise" ficam aprovados junto.
-- Motoristas que já existem hoje (inclusive o de teste) ficam dispensados.

alter table public.drivers add column if not exists docs_required boolean;

-- quem já está cadastrado antes deste SQL fica dispensado; os novos entram exigindo
update public.drivers set docs_required = false where docs_required is null;
alter table public.drivers alter column docs_required set default true;
alter table public.drivers alter column docs_required set not null;

-- documentos obrigatórios que faltam (ou foram recusados) para um motorista
create or replace function public.driver_missing_docs(p_driver uuid)
returns text[]
language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(req.t order by req.ord), '{}')
    from (values ('cnh', 1), ('crlv', 2), ('selfie', 3)) as req(t, ord)
   where not exists (
     select 1 from public.driver_documents dd
      where dd.driver_id = p_driver and dd.doc_type = req.t
        and dd.status in ('pending', 'approved'));
$$;
revoke execute on function public.driver_missing_docs(uuid) from public, anon, authenticated;

create or replace function public.admin_set_driver_status(p_driver_id uuid, p_status text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  d public.drivers;
  v_missing text[];
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_status not in ('pending', 'approved', 'blocked') then
    raise exception 'Status inválido';
  end if;
  select * into d from public.drivers where id = p_driver_id for update;
  if not found then raise exception 'Motorista não encontrado'; end if;

  if p_status = 'approved' and d.status <> 'approved' and d.docs_required then
    v_missing := public.driver_missing_docs(p_driver_id);
    if cardinality(v_missing) > 0 then
      raise exception 'Faltam documentos: %', replace(replace(replace(
        array_to_string(v_missing, ', '), 'cnh', 'CNH'), 'crlv', 'CRLV'), 'selfie', 'foto de perfil');
    end if;
    update public.driver_documents
       set status = 'approved', reviewed_at = now()
     where driver_id = p_driver_id and doc_type in ('cnh', 'crlv', 'selfie') and status = 'pending';
  end if;

  update public.drivers
     set status = p_status,
         is_online = case when p_status = 'approved' then is_online else false end
   where id = p_driver_id;
end;
$$;

-- documentos de um motorista para o painel (só administradores)
create or replace function public.admin_driver_documents(p_driver_id uuid)
returns table (id uuid, doc_type text, file_path text, status text, note text,
               expires_at date, submitted_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select dd.id, dd.doc_type, dd.file_path, dd.status, dd.note, dd.expires_at, dd.submitted_at
      from public.driver_documents dd
     where dd.driver_id = p_driver_id
     order by array_position(array['cnh', 'crlv', 'selfie', 'antecedentes', 'residencia'], dd.doc_type);
end;
$$;
revoke execute on function public.admin_driver_documents(uuid) from public, anon;
grant execute on function public.admin_driver_documents(uuid) to authenticated;

-- ------------------------------------------------------------------
-- Nota do passageiro (1 a 5 estrelas, dada pelo motorista ao fim da corrida)
-- O motorista já avaliava; agora a média fica guardada e aparece para os dois.
-- ------------------------------------------------------------------
alter table public.profiles add column if not exists rating_avg numeric(3,2) not null default 5.00;
alter table public.profiles add column if not exists rating_count integer not null default 0;

-- recalcula a média de quem já foi avaliado como passageiro
update public.profiles p
   set rating_count = x.n, rating_avg = x.media
  from (select rr.ratee_id, count(*)::integer as n, round(avg(rr.stars), 2) as media
          from public.ride_ratings rr
          join public.rides r on r.id = rr.ride_id and rr.ratee_id = r.passenger_id
         group by rr.ratee_id) x
 where p.id = x.ratee_id;

create or replace function public.rate_ride(p_ride_id uuid, p_stars integer, p_comment text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_ratee uuid;
begin
  if p_stars is null or p_stars not between 1 and 5 then
    raise exception 'A nota vai de 1 a 5 estrelas';
  end if;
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
           rating_avg = round(((d.rating_avg * d.rating_count) + p_stars) / (d.rating_count + 1), 2)
     where d.id = v_ratee;
  else
    update public.profiles p
       set rating_count = p.rating_count + 1,
           rating_avg = round(((p.rating_avg * p.rating_count) + p_stars) / (p.rating_count + 1), 2)
     where p.id = v_ratee;
  end if;
end;
$$;

-- corrida ativa: o motorista passa a ver a nota do passageiro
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
    select jsonb_build_object('name', p.full_name, 'phone', p.phone,
                              'rating', p.rating_avg, 'rating_count', p.rating_count)
      from public.profiles p where p.id = r.passenger_id));
  return v;
end;
$$;

-- ------------------------------------------------------------------
-- Privacidade (revisão de segurança)
-- ------------------------------------------------------------------
-- 1) a nota do passageiro pode ser lida (a leitura de profiles é por coluna)
grant select (rating_avg, rating_count) on public.profiles to authenticated;

-- 2) o número da CNH deixa de aparecer para o passageiro da corrida.
--    Antes, quem estava numa corrida conseguia ler a ficha inteira do motorista.
--    Agora só o próprio motorista (pela função abaixo) e a administração veem.
revoke select on public.drivers from authenticated;
grant select (id, status, cnh_has_ear, is_online, lat, lng, location_updated_at,
              rating_avg, rating_count, created_at, categories, docs_required)
  on public.drivers to authenticated;

create or replace function public.admin_driver_cnh()
returns table (driver_id uuid, cnh_number text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query select d.id, d.cnh_number from public.drivers d;
end;
$$;
revoke execute on function public.admin_driver_cnh() from public, anon;
grant execute on function public.admin_driver_cnh() to authenticated;

-- 3) posição do carro para o passageiro: vai pelo canal privado do passageiro
--    ("u:<id>", evento driver_pos) e só durante a corrida. Antes ia pelo tempo real
--    da tabela drivers, que também espalhava a posição de motoristas parados.
create or replace function public.update_driver_location(
  p_lat double precision, p_lng double precision)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_pax uuid;
begin
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  update public.drivers
     set lat = p_lat, lng = p_lng, location_updated_at = now()
   where id = auth.uid();
  perform public.meter_tick(auth.uid(), p_lat, p_lng);

  select r.passenger_id into v_pax from public.rides r
   where r.driver_id = auth.uid() and r.status in ('accepted', 'arriving', 'in_progress')
   limit 1;
  if v_pax is not null and to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    begin
      execute 'select realtime.send($1, $2, $3, true)'
        using jsonb_build_object('lat', p_lat, 'lng', p_lng), 'driver_pos', 'u:' || v_pax::text;
    exception when others then
      null; -- o passageiro também recebe a posição na verificação de reserva
    end;
  end if;
end;
$$;

do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'drivers') then
    alter publication supabase_realtime drop table public.drivers;
  end if;
end $$;
