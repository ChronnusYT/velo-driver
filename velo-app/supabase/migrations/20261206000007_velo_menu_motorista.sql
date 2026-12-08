-- Velo 12 - Menu do motorista: documentos, troca de veículo e resumo
-- Pode rodar mais de uma vez.

-- ------------------------------------------------------------------
-- Documentos do motorista (fotos ficam no Storage, bucket privado)
-- ------------------------------------------------------------------
create table if not exists public.driver_documents (
  id           uuid primary key default gen_random_uuid(),
  driver_id    uuid not null references public.drivers (id) on delete cascade,
  doc_type     text not null check (doc_type in ('cnh', 'crlv', 'antecedentes', 'selfie', 'residencia')),
  file_path    text not null,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note         text,
  expires_at   date,
  submitted_at timestamptz not null default now(),
  reviewed_at  timestamptz,
  unique (driver_id, doc_type)
);
alter table public.driver_documents enable row level security;
revoke all on public.driver_documents from anon, authenticated;
grant select on public.driver_documents to authenticated;
drop policy if exists driver_documents_select on public.driver_documents;
create policy driver_documents_select on public.driver_documents for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

-- bucket privado: cada motorista só mexe na própria pasta (<id>/arquivo)
do $do$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('driver-docs', 'driver-docs', false, 8388608, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  on conflict (id) do nothing;
  execute 'drop policy if exists driver_docs_insert on storage.objects';
  execute 'drop policy if exists driver_docs_select on storage.objects';
  execute 'drop policy if exists driver_docs_update on storage.objects';
  execute $p$create policy driver_docs_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy driver_docs_update on storage.objects for update to authenticated
    using (bucket_id = 'driver-docs' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy driver_docs_select on storage.objects for select to authenticated
    using (bucket_id = 'driver-docs' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())))$p$;
end
$do$;

create or replace function public.submit_document(p_doc_type text, p_file_path text, p_expires_at date default null)
returns public.driver_documents
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.driver_documents;
begin
  if not exists (select 1 from public.drivers where id = v_uid) then
    raise exception 'Conta não é de motorista';
  end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> v_uid::text then
    raise exception 'Arquivo inválido';
  end if;
  if p_expires_at is not null and p_expires_at < current_date then
    raise exception 'Este documento já está vencido';
  end if;
  insert into public.driver_documents (driver_id, doc_type, file_path, expires_at)
  values (v_uid, p_doc_type, left(p_file_path, 300), p_expires_at)
  on conflict (driver_id, doc_type) do update
     set file_path = excluded.file_path, expires_at = excluded.expires_at,
         status = 'pending', note = null, submitted_at = now(), reviewed_at = null
  returning * into r;
  return r;
end;
$$;

create or replace function public.admin_review_document(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'Explique ao motorista o motivo da recusa';
  end if;
  update public.driver_documents
     set status = case when p_approve then 'approved' else 'rejected' end,
         note = nullif(left(trim(p_note), 300), ''), reviewed_at = now()
   where id = p_id;
  if not found then raise exception 'Documento não encontrado'; end if;
end;
$$;

-- ------------------------------------------------------------------
-- Troca de veículo: o motorista pede, a equipe aprova
-- ------------------------------------------------------------------
create table if not exists public.vehicle_change_requests (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.drivers (id) on delete cascade,
  plate       text not null,
  model       text not null,
  color       text not null,
  year        integer not null check (year between 1990 and 2100),
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected', 'cancelled')),
  note        text,
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz
);
create unique index if not exists vehicle_change_one_pending
  on public.vehicle_change_requests (driver_id) where status = 'pending';
alter table public.vehicle_change_requests enable row level security;
revoke all on public.vehicle_change_requests from anon, authenticated;
grant select on public.vehicle_change_requests to authenticated;
drop policy if exists vehicle_change_select on public.vehicle_change_requests;
create policy vehicle_change_select on public.vehicle_change_requests for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.request_vehicle_change(p_plate text, p_model text, p_color text, p_year integer)
returns public.vehicle_change_requests
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_plate text := upper(regexp_replace(coalesce(p_plate, ''), '[^A-Za-z0-9]', '', 'g'));
  r public.vehicle_change_requests;
begin
  if not exists (select 1 from public.drivers where id = v_uid) then
    raise exception 'Conta não é de motorista';
  end if;
  if v_plate !~ '^[A-Z]{3}[0-9][A-Z0-9][0-9]{2}$' then raise exception 'Placa inválida. Ex.: ABC1D23'; end if;
  if coalesce(trim(p_model), '') = '' or coalesce(trim(p_color), '') = '' then
    raise exception 'Informe modelo e cor';
  end if;
  if p_year is null or p_year < 2008 or p_year > extract(year from now())::int + 1 then
    raise exception 'Ano do veículo inválido';
  end if;
  update public.vehicle_change_requests set status = 'cancelled', reviewed_at = now()
   where driver_id = v_uid and status = 'pending';
  insert into public.vehicle_change_requests (driver_id, plate, model, color, year)
  values (v_uid, v_plate, left(trim(p_model), 60), left(trim(p_color), 30), p_year)
  returning * into r;
  return r;
end;
$$;

create or replace function public.cancel_vehicle_change()
returns void
language sql security definer set search_path = ''
as $$
  update public.vehicle_change_requests set status = 'cancelled', reviewed_at = now()
   where driver_id = auth.uid() and status = 'pending';
$$;

create or replace function public.admin_review_vehicle_change(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare r public.vehicle_change_requests;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  select * into r from public.vehicle_change_requests where id = p_id and status = 'pending' for update;
  if not found then raise exception 'Pedido não encontrado ou já analisado'; end if;
  if p_approve then
    insert into public.vehicles (driver_id, plate, model, color, year)
    values (r.driver_id, r.plate, r.model, r.color, r.year)
    on conflict (driver_id) do update
       set plate = excluded.plate, model = excluded.model, color = excluded.color, year = excluded.year;
    -- documento do carro antigo não vale para o novo
    update public.driver_documents set status = 'rejected', note = 'Envie o CRLV do veículo novo', reviewed_at = now()
     where driver_id = r.driver_id and doc_type = 'crlv';
  end if;
  update public.vehicle_change_requests
     set status = case when p_approve then 'approved' else 'rejected' end,
         note = nullif(left(trim(coalesce(p_note, '')), 300), ''), reviewed_at = now()
   where id = p_id;
end;
$$;

-- ------------------------------------------------------------------
-- Resumo para o menu do motorista (uma chamada só)
-- ------------------------------------------------------------------
create or replace function public.my_driver_summary()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  d public.drivers;
  p public.profiles;
  v jsonb;
  docs jsonb;
  req jsonb;
  v_offered integer;
  v_done integer;
  v_cancel integer;
begin
  select * into d from public.drivers where id = v_uid;
  if not found then raise exception 'Conta não é de motorista'; end if;
  select * into p from public.profiles where id = v_uid;
  select to_jsonb(x) - 'id' - 'driver_id' - 'created_at' into v from public.vehicles x where x.driver_id = v_uid;
  select coalesce(jsonb_object_agg(doc_type, jsonb_build_object(
           'status', case when status = 'approved' and expires_at is not null and expires_at < current_date then 'expired' else status end,
           'note', note, 'expires_at', expires_at, 'submitted_at', submitted_at)), '{}'::jsonb)
    into docs from public.driver_documents where driver_id = v_uid;
  select jsonb_build_object('status', status, 'plate', plate, 'model', model, 'color', color, 'year', year,
                            'note', note, 'created_at', created_at)
    into req from public.vehicle_change_requests
   where driver_id = v_uid order by created_at desc limit 1;
  select count(*) filter (where status = 'completed'),
         count(*) filter (where status = 'cancelled' and cancelled_by = v_uid)
    into v_done, v_cancel
    from public.rides where driver_id = v_uid and created_at > now() - interval '30 days';
  v_offered := v_done + v_cancel;
  return jsonb_build_object(
    'name', p.full_name,
    'phone', p.phone,
    'status', d.status,
    'rating', d.rating_avg,
    'rating_count', d.rating_count,
    'member_since', d.created_at,
    'cnh_last4', right(coalesce(d.cnh_number, ''), 4),
    'cnh_has_ear', d.cnh_has_ear,
    'categories', to_jsonb(d.categories),
    'rides_total', (select count(*) from public.rides where driver_id = v_uid and status = 'completed'),
    'completion_30d', case when v_offered > 0 then round(100.0 * v_done / v_offered) else null end,
    'level', public.driver_level(v_uid),
    'vehicle', v,
    'documents', docs,
    'vehicle_request', req
  );
end;
$$;

revoke all on function public.submit_document(text, text, date) from public, anon;
revoke all on function public.admin_review_document(uuid, boolean, text) from public, anon;
revoke all on function public.request_vehicle_change(text, text, text, integer) from public, anon;
revoke all on function public.cancel_vehicle_change() from public, anon;
revoke all on function public.admin_review_vehicle_change(uuid, boolean, text) from public, anon;
revoke all on function public.my_driver_summary() from public, anon;
grant execute on function public.submit_document(text, text, date) to authenticated;
grant execute on function public.admin_review_document(uuid, boolean, text) to authenticated;
grant execute on function public.request_vehicle_change(text, text, text, integer) to authenticated;
grant execute on function public.cancel_vehicle_change() to authenticated;
grant execute on function public.admin_review_vehicle_change(uuid, boolean, text) to authenticated;
grant execute on function public.my_driver_summary() to authenticated;
