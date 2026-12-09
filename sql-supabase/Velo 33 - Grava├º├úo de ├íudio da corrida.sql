-- Velo 33 - Gravação de áudio da corrida
-- Pode rodar mais de uma vez.
--
-- Registra no banco quando uma gravação de segurança começa e termina.
-- O arquivo de áudio fica no aparelho de quem gravou (não é enviado nesta
-- versão); o registro serve para o atendimento saber que a gravação existe.
-- A outra parte é avisada no chat da corrida quando a gravação começa.

create table if not exists public.ride_audio (
  id uuid primary key default gen_random_uuid(),
  ride_id uuid not null references public.rides (id),
  recorded_by uuid not null references public.profiles (id),
  role text not null check (role in ('driver', 'passenger')),
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  status text not null default 'gravado' check (status in ('gravado', 'apagado')),
  created_at timestamptz not null default now()
);
create index if not exists ride_audio_ride_idx
  on public.ride_audio (ride_id, started_at desc);

alter table public.ride_audio enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'ride_audio' and policyname = 'ride_audio_admin'
  ) then
    create policy ride_audio_admin on public.ride_audio
      for select using (public.is_admin());
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'ride_audio' and policyname = 'ride_audio_partes'
  ) then
    create policy ride_audio_partes on public.ride_audio
      for select using (
        exists (select 1 from public.rides r where r.id = ride_audio.ride_id
                 and (r.passenger_id = auth.uid() or r.driver_id = auth.uid()))
      );
  end if;
end $$;

create or replace function public.ride_audio_start(p_ride_id uuid)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_id uuid;
begin
  select * into r from public.rides where id = p_ride_id;
  if not found or (r.passenger_id is distinct from v_uid and r.driver_id is distinct from v_uid) then
    raise exception 'Sem permissão para esta corrida';
  end if;
  if r.status not in ('accepted', 'arriving', 'in_progress') then
    raise exception 'Sem corrida ativa para gravar';
  end if;
  insert into public.ride_audio (ride_id, recorded_by, role)
  values (p_ride_id, v_uid, case when v_uid = r.driver_id then 'driver' else 'passenger' end)
  returning id into v_id;
  return v_id;
end;
$$;

create or replace function public.ride_audio_stop(p_ride_id uuid, p_duration_seconds integer default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  update public.ride_audio
     set ended_at = now(),
         duration_seconds = case
                              when p_duration_seconds is not null and p_duration_seconds >= 0
                              then p_duration_seconds
                            end
   where ride_id = p_ride_id and recorded_by = v_uid and ended_at is null;
end;
$$;

revoke execute on function public.ride_audio_start(uuid) from public, anon;
revoke execute on function public.ride_audio_stop(uuid, integer) from public, anon;
grant execute on function public.ride_audio_start(uuid) to authenticated;
grant execute on function public.ride_audio_stop(uuid, integer) to authenticated;

-- Conferência (só leitura): gravações das últimas corridas.
-- select ra.ride_id, ra.role, ra.started_at, ra.ended_at, ra.duration_seconds
--   from public.ride_audio ra order by ra.started_at desc limit 10;
