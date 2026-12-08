-- Velo 20 - Selfie do dia para ficar online
-- Precisa do Velo 12 (pasta privada driver-docs). Pode rodar mais de uma vez.
--
-- Uma vez por dia (horário de Natal), antes do primeiro "Ficar online", o motorista tira
-- uma selfie. Modos (a administração escolhe no painel):
--   review_after  (padrão) fica online na hora; a equipe confere depois e pode recusar
--   approve_first           só fica online depois que a equipe aprovar a selfie do dia
--   off                     desligado

alter table public.fare_settings add column if not exists daily_selfie_mode text not null default 'review_after'
  check (daily_selfie_mode in ('off', 'review_after', 'approve_first'));

create table if not exists public.driver_daily_checks (
  id          uuid primary key default gen_random_uuid(),
  driver_id   uuid not null references public.drivers (id) on delete cascade,
  day         date not null,
  file_path   text not null,
  status      text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  note        text,
  created_at  timestamptz not null default now(),
  reviewed_at timestamptz,
  unique (driver_id, day)
);
alter table public.driver_daily_checks enable row level security;
revoke all on public.driver_daily_checks from anon, authenticated;
grant select on public.driver_daily_checks to authenticated;
drop policy if exists daily_checks_select on public.driver_daily_checks;
create policy daily_checks_select on public.driver_daily_checks for select to authenticated
using (driver_id = (select auth.uid()) or (select public.is_admin()));

create or replace function public.velo_today()
returns date
language sql stable set search_path = ''
as $$ select (now() at time zone 'America/Fortaleza')::date $$;

-- situação de hoje para o app do motorista
create or replace function public.my_daily_check()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'mode', (select s.daily_selfie_mode from public.fare_settings s where s.id = 1),
    'status', c.status,
    'note', c.note)
    from (select 1) one
    left join public.driver_daily_checks c on c.driver_id = auth.uid() and c.day = public.velo_today();
$$;

create or replace function public.submit_daily_selfie(p_file_path text)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if not exists (select 1 from public.drivers where id = v_uid and status = 'approved') then
    raise exception 'Só motorista aprovado faz a selfie do dia';
  end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> v_uid::text then
    raise exception 'Arquivo inválido';
  end if;
  insert into public.driver_daily_checks (driver_id, day, file_path, status)
  values (v_uid, public.velo_today(), left(p_file_path, 300), 'pending')
  on conflict (driver_id, day) do update
     set file_path = excluded.file_path, status = 'pending', note = null,
         created_at = now(), reviewed_at = null
   where public.driver_daily_checks.status <> 'approved';
  return public.my_daily_check();
end;
$$;

-- regra aplicada no banco: sem a selfie do dia não fica online
create or replace function public.enforce_daily_selfie()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_mode text;
  v_status text;
begin
  if not new.is_online or coalesce(old.is_online, false) then return new; end if;
  select s.daily_selfie_mode into v_mode from public.fare_settings s where s.id = 1;
  if coalesce(v_mode, 'off') = 'off' then return new; end if;
  select c.status into v_status from public.driver_daily_checks c
   where c.driver_id = new.id and c.day = public.velo_today();
  if v_status is null then
    raise exception 'SELFIE_DO_DIA: tire a selfie do dia para ficar online';
  elsif v_status = 'rejected' then
    raise exception 'SELFIE_RECUSADA: a selfie de hoje foi recusada. Fale com a equipe VELO';
  elsif v_mode = 'approve_first' and v_status <> 'approved' then
    raise exception 'SELFIE_EM_ANALISE: aguarde a equipe VELO validar sua selfie de hoje';
  end if;
  return new;
end;
$$;

drop trigger if exists before_driver_online_selfie on public.drivers;
create trigger before_driver_online_selfie
  before update of is_online on public.drivers
  for each row execute function public.enforce_daily_selfie();

-- painel
create or replace function public.admin_daily_checks(p_day date default null)
returns table (id uuid, driver_id uuid, driver_name text, file_path text, profile_selfie text,
               status text, note text, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select c.id, c.driver_id, p.full_name, c.file_path,
           (select dd.file_path from public.driver_documents dd
             where dd.driver_id = c.driver_id and dd.doc_type = 'selfie'),
           c.status, c.note, c.created_at
      from public.driver_daily_checks c
      join public.profiles p on p.id = c.driver_id
     where c.day = coalesce(p_day, public.velo_today())
     order by (c.status = 'pending') desc, c.created_at desc;
end;
$$;

create or replace function public.admin_review_daily_check(p_id uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c public.driver_daily_checks;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'Explique ao motorista o motivo da recusa';
  end if;
  update public.driver_daily_checks
     set status = case when p_approve then 'approved' else 'rejected' end,
         note = nullif(left(trim(p_note), 300), ''), reviewed_at = now()
   where id = p_id
  returning * into c;
  if not found then raise exception 'Selfie não encontrada'; end if;
  -- recusou: o motorista sai do ar na hora
  if not p_approve then
    update public.drivers set is_online = false where id = c.driver_id;
  end if;
end;
$$;

create or replace function public.admin_set_selfie_mode(p_mode text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.fare_settings set daily_selfie_mode = p_mode where id = 1;
end;
$$;

revoke execute on function public.my_daily_check() from public, anon;
revoke execute on function public.submit_daily_selfie(text) from public, anon;
revoke execute on function public.enforce_daily_selfie() from public, anon, authenticated;
revoke execute on function public.admin_daily_checks(date) from public, anon;
revoke execute on function public.admin_review_daily_check(uuid, boolean, text) from public, anon;
revoke execute on function public.admin_set_selfie_mode(text) from public, anon;
grant execute on function public.my_daily_check() to authenticated;
grant execute on function public.submit_daily_selfie(text) to authenticated;
grant execute on function public.admin_daily_checks(date) to authenticated;
grant execute on function public.admin_review_daily_check(uuid, boolean, text) to authenticated;
grant execute on function public.admin_set_selfie_mode(text) to authenticated;
