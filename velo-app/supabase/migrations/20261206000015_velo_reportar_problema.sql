-- Velo 21 - Reportar um problema no mapa (estilo Waze)
-- Pode rodar mais de uma vez.
--
-- Motoristas aprovados avisam: trânsito, polícia, acidente, perigo, fechamento de rua,
-- faixa fechada, problema no mapa e mau tempo. O aviso aparece no mapa dos outros
-- motoristas por um tempo (conforme o tipo). Quem passa pode confirmar ("ainda está aí")
-- ou negar; 2 negativas apagam o aviso. "Problema no mapa" vai só para a administração.

create table if not exists public.road_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.drivers (id) on delete cascade,
  kind        text not null check (kind in ('transito', 'policia', 'acidente', 'perigo',
                                            'fechamento', 'faixa', 'mapa', 'tempo')),
  lat         double precision not null,
  lng         double precision not null,
  note        text,
  confirms    integer not null default 0,
  denies      integer not null default 0,
  created_at  timestamptz not null default now(),
  expires_at  timestamptz not null
);
create index if not exists road_reports_active on public.road_reports (expires_at);

create table if not exists public.road_report_votes (
  report_id uuid not null references public.road_reports (id) on delete cascade,
  driver_id uuid not null references public.drivers (id) on delete cascade,
  still_there boolean not null,
  created_at timestamptz not null default now(),
  primary key (report_id, driver_id)
);

alter table public.road_reports enable row level security;
alter table public.road_report_votes enable row level security;
revoke all on public.road_reports, public.road_report_votes from anon, authenticated;
-- leitura só pelas funções abaixo (sem acesso direto à tabela)

create or replace function public.road_report_ttl(p_kind text)
returns interval
language sql immutable set search_path = ''
as $$
  select case p_kind
    when 'transito' then interval '30 minutes'
    when 'tempo' then interval '60 minutes'
    when 'policia' then interval '60 minutes'
    when 'acidente' then interval '90 minutes'
    when 'perigo' then interval '2 hours'
    when 'fechamento' then interval '6 hours'
    when 'faixa' then interval '6 hours'
    else interval '7 days' end
$$;

create or replace function public.report_road(p_kind text, p_lat double precision, p_lng double precision,
                                              p_note text default null)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid;
begin
  if not exists (select 1 from public.drivers where id = v_uid and status = 'approved') then
    raise exception 'Só motorista aprovado pode reportar';
  end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Localização inválida';
  end if;
  if (select count(*) from public.road_reports
       where reporter_id = v_uid and created_at > now() - interval '1 hour') >= 20 then
    raise exception 'Muitos avisos em pouco tempo. Tente mais tarde';
  end if;

  -- mesmo tipo a menos de ~300 m e ainda ativo: vira confirmação do aviso existente
  select r.id into v_id from public.road_reports r
   where r.kind = p_kind and r.expires_at > now()
     and abs(r.lat - p_lat) < 0.0027 and abs(r.lng - p_lng) < 0.0027
   order by r.created_at desc limit 1;
  if v_id is not null then
    update public.road_reports
       set confirms = confirms + 1, expires_at = now() + public.road_report_ttl(p_kind)
     where id = v_id;
    return jsonb_build_object('id', v_id, 'merged', true);
  end if;

  insert into public.road_reports (reporter_id, kind, lat, lng, note, expires_at)
  values (v_uid, p_kind, p_lat, p_lng, nullif(left(trim(p_note), 200), ''),
          now() + public.road_report_ttl(p_kind))
  returning id into v_id;
  return jsonb_build_object('id', v_id, 'merged', false);
end;
$$;

-- avisos ativos perto (raio em km, máx. 30), para o mapa dos motoristas
create or replace function public.road_reports_near(p_lat double precision, p_lng double precision,
                                                    p_km double precision default 15)
returns table (id uuid, kind text, lat double precision, lng double precision,
               confirms integer, created_at timestamptz, mine boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_deg double precision := least(greatest(coalesce(p_km, 15), 1), 30) / 111.0;
begin
  if not exists (select 1 from public.drivers d where d.id = auth.uid() and d.status = 'approved')
     and not public.is_admin() then
    return;
  end if;
  return query
    select r.id, r.kind, r.lat, r.lng, r.confirms, r.created_at, r.reporter_id = auth.uid()
      from public.road_reports r
     where r.expires_at > now() and r.kind <> 'mapa'
       and abs(r.lat - p_lat) < v_deg and abs(r.lng - p_lng) < v_deg / cos(radians(p_lat))
     order by r.created_at desc
     limit 200;
end;
$$;

create or replace function public.vote_road_report(p_id uuid, p_still_there boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.road_reports;
begin
  if not exists (select 1 from public.drivers where id = v_uid and status = 'approved') then
    raise exception 'Só motorista aprovado pode confirmar';
  end if;
  select * into r from public.road_reports where id = p_id and expires_at > now();
  if not found then return; end if;
  if r.reporter_id = v_uid then return; end if;
  insert into public.road_report_votes (report_id, driver_id, still_there)
  values (p_id, v_uid, p_still_there)
  on conflict (report_id, driver_id) do update set still_there = excluded.still_there, created_at = now();
  if p_still_there then
    update public.road_reports
       set confirms = confirms + 1, expires_at = greatest(expires_at, now() + public.road_report_ttl(kind))
     where id = p_id;
  else
    update public.road_reports
       set denies = denies + 1,
           expires_at = case when denies + 1 >= 2 then now() else expires_at end
     where id = p_id;
  end if;
end;
$$;

-- minhas contribuições (últimos 30 dias)
create or replace function public.my_road_reports()
returns table (id uuid, kind text, lat double precision, lng double precision,
               confirms integer, created_at timestamptz, active boolean)
language sql stable security definer set search_path = ''
as $$
  select r.id, r.kind, r.lat, r.lng, r.confirms, r.created_at, r.expires_at > now()
    from public.road_reports r
   where r.reporter_id = auth.uid() and r.created_at > now() - interval '30 days'
   order by r.created_at desc limit 50;
$$;

-- painel: todos os avisos das últimas 24 h (inclui "problema no mapa")
create or replace function public.admin_road_reports()
returns table (id uuid, kind text, lat double precision, lng double precision, note text,
               confirms integer, denies integer, created_at timestamptz, active boolean, reporter text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select r.id, r.kind, r.lat, r.lng, r.note, r.confirms, r.denies, r.created_at,
           r.expires_at > now(), p.full_name
      from public.road_reports r join public.profiles p on p.id = r.reporter_id
     where r.created_at > now() - interval '24 hours' or (r.kind = 'mapa' and r.expires_at > now())
     order by r.created_at desc limit 300;
end;
$$;

revoke execute on function public.report_road(text, double precision, double precision, text) from public, anon;
revoke execute on function public.road_reports_near(double precision, double precision, double precision) from public, anon;
revoke execute on function public.vote_road_report(uuid, boolean) from public, anon;
revoke execute on function public.my_road_reports() from public, anon;
revoke execute on function public.admin_road_reports() from public, anon;
grant execute on function public.report_road(text, double precision, double precision, text) to authenticated;
grant execute on function public.road_reports_near(double precision, double precision, double precision) to authenticated;
grant execute on function public.vote_road_report(uuid, boolean) to authenticated;
grant execute on function public.my_road_reports() to authenticated;
grant execute on function public.admin_road_reports() to authenticated;
