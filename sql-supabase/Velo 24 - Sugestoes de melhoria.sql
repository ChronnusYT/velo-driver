-- Velo 24 - Sugestões de melhoria (motorista e passageiro)
-- Pode rodar mais de uma vez. Só cria coisas novas: não altera nem apaga dados existentes.
--
-- No app, "Sugerir melhoria": categoria + texto + print opcional.
-- No painel, aba "Sugestões": a equipe analisa por semana e muda a situação
-- (nova, em análise, aprovada, recusada, lançada). Ao aprovar ou lançar, quem
-- sugeriu recebe uma notificação.

create table if not exists public.improvement_suggestions (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null references public.profiles (id) on delete cascade,
  role            text not null,
  category        text not null check (category in ('mapa', 'botoes', 'pagamento', 'corrida', 'cadastro', 'outro')),
  body            text not null check (length(body) between 5 and 1000),
  screenshot_path text,
  app_version     text,
  status          text not null default 'nova'
                  check (status in ('nova', 'em_analise', 'aprovada', 'recusada', 'lancada')),
  admin_note      text,
  reviewed_by     text,
  reviewed_at     timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists improvement_suggestions_created on public.improvement_suggestions (created_at desc);
create index if not exists improvement_suggestions_user on public.improvement_suggestions (user_id, created_at desc);

alter table public.improvement_suggestions enable row level security;
revoke all on public.improvement_suggestions from anon, authenticated;
-- acesso só pelas funções abaixo

-- bucket privado para os prints: cada usuário só envia na própria pasta (<id>/arquivo);
-- o admin vê todos
do $do$
begin
  if to_regclass('storage.buckets') is null then return; end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('suggestions', 'suggestions', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
  on conflict (id) do nothing;
  execute 'drop policy if exists suggestions_insert on storage.objects';
  execute 'drop policy if exists suggestions_select on storage.objects';
  execute $p$create policy suggestions_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'suggestions' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy suggestions_select on storage.objects for select to authenticated
    using (bucket_id = 'suggestions' and ((storage.foldername(name))[1] = (select auth.uid())::text or (select public.is_admin())))$p$;
end
$do$;

-- usuário envia uma sugestão (máx. 5 por dia, para evitar spam)
create or replace function public.suggest_improvement(p_category text, p_body text,
                                                      p_screenshot_path text default null,
                                                      p_app_version text default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_body text := trim(coalesce(p_body, ''));
  v_path text := nullif(trim(coalesce(p_screenshot_path, '')), '');
  v_role text;
  v_id uuid;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if p_category not in ('mapa', 'botoes', 'pagamento', 'corrida', 'cadastro', 'outro') then
    raise exception 'Escolha uma categoria';
  end if;
  if length(v_body) < 5 then raise exception 'Conte um pouco mais sobre a sua ideia'; end if;
  if v_path is not null and split_part(v_path, '/', 1) <> v_uid::text then
    raise exception 'Imagem inválida';
  end if;
  if (select count(*) from public.improvement_suggestions
       where user_id = v_uid and created_at > now() - interval '1 day') >= 5 then
    raise exception 'Você já enviou 5 sugestões hoje. Obrigado! Tente de novo amanhã.';
  end if;
  select role::text into v_role from public.profiles where id = v_uid;

  insert into public.improvement_suggestions (user_id, role, category, body, screenshot_path, app_version)
  values (v_uid, coalesce(v_role, 'passenger'), p_category, left(v_body, 1000), v_path, left(p_app_version, 40))
  returning id into v_id;
  return v_id;
end;
$$;

-- as sugestões do próprio usuário, com a situação e a resposta da equipe
create or replace function public.my_suggestions()
returns table (id uuid, category text, body text, status text, admin_note text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select s.id, s.category, s.body, s.status, s.admin_note, s.created_at
    from public.improvement_suggestions s
   where s.user_id = auth.uid()
   order by s.created_at desc
   limit 50;
$$;

-- painel: lista (filtro opcional de situação e período)
create or replace function public.admin_suggestions(p_status text default null, p_days integer default 90)
returns table (id uuid, user_id uuid, name text, phone text, role text, category text, body text,
               screenshot_path text, app_version text, status text, admin_note text,
               reviewed_by text, reviewed_at timestamptz, created_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select s.id, s.user_id, p.full_name, p.phone, s.role, s.category, s.body, s.screenshot_path,
           s.app_version, s.status, s.admin_note, s.reviewed_by, s.reviewed_at, s.created_at
      from public.improvement_suggestions s
      join public.profiles p on p.id = s.user_id
     where (p_status is null or s.status = p_status)
       and s.created_at > now() - make_interval(days => greatest(coalesce(p_days, 90), 1))
     order by s.created_at desc
     limit 500;
end;
$$;

-- painel: muda a situação; ao aprovar ou lançar, avisa quem sugeriu
create or replace function public.admin_set_suggestion_status(p_id uuid, p_status text,
                                                              p_note text default null,
                                                              p_agent_name text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid;
  v_old text;
  v_token text;
  v_note text := nullif(trim(coalesce(p_note, '')), '');
  v_title text;
  v_msg text;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if p_status not in ('nova', 'em_analise', 'aprovada', 'recusada', 'lancada') then
    raise exception 'Situação inválida';
  end if;
  select user_id, status into v_user, v_old from public.improvement_suggestions where id = p_id;
  if v_user is null then raise exception 'Sugestão não encontrada'; end if;

  update public.improvement_suggestions
     set status = p_status,
         admin_note = coalesce(v_note, admin_note),
         reviewed_by = coalesce(nullif(trim(coalesce(p_agent_name, '')), ''), reviewed_by),
         reviewed_at = now()
   where id = p_id;

  if p_status in ('aprovada', 'lancada') and p_status is distinct from v_old then
    if p_status = 'aprovada' then
      v_title := 'Sua sugestão foi aprovada!';
      v_msg := 'A equipe VELO gostou da sua ideia e vai trabalhar nela.';
    else
      v_title := 'Sua sugestão já está no app!';
      v_msg := 'A melhoria que você sugeriu foi lançada. Obrigado por ajudar a VELO.';
    end if;
    select push_token into v_token from public.profiles where id = v_user;
    if v_token is not null and to_regprocedure('public.send_expo_push(jsonb)') is not null then
      begin
        perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
          'to', v_token,
          'title', v_title,
          'body', coalesce(left(v_note, 120), v_msg),
          'sound', 'default',
          'channelId', 'corridas',
          'data', jsonb_build_object('type', 'suggestion', 'id', p_id)
        )));
      exception when others then null;
      end;
    end if;
  end if;
end;
$$;

revoke execute on function public.suggest_improvement(text, text, text, text) from public, anon;
revoke execute on function public.my_suggestions() from public, anon;
revoke execute on function public.admin_suggestions(text, integer) from public, anon;
revoke execute on function public.admin_set_suggestion_status(uuid, text, text, text) from public, anon;
grant execute on function public.suggest_improvement(text, text, text, text) to authenticated;
grant execute on function public.my_suggestions() to authenticated;
grant execute on function public.admin_suggestions(text, integer) to authenticated;
grant execute on function public.admin_set_suggestion_status(uuid, text, text, text) to authenticated;

-- ============================================================================
-- Resumo semanal automático (toda segunda, 08:00 de Natal/Mossoró = 11:00 UTC)
-- O pg_cron roda dentro do Supabase (plano gratuito), sem computador ligado.
-- ============================================================================
create table if not exists public.suggestion_digests (
  id          uuid primary key default gen_random_uuid(),
  week_start  date not null unique,
  week_end    date not null,
  total       integer not null default 0,
  drivers     integer not null default 0,
  passengers  integer not null default 0,
  by_category jsonb not null default '{}'::jsonb,
  pending     integer not null default 0,
  created_at  timestamptz not null default now()
);
alter table public.suggestion_digests enable row level security;
revoke all on public.suggestion_digests from anon, authenticated;

-- monta (ou refaz) o resumo da semana anterior: segunda a domingo, horário de Natal
create or replace function public.build_suggestion_digest(p_week_start date default null)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_start date := coalesce(p_week_start,
                   (date_trunc('week', (now() at time zone 'America/Fortaleza')) - interval '7 days')::date);
  v_end date := v_start + 6;
  v_from timestamptz := (v_start::timestamp) at time zone 'America/Fortaleza';
  v_to timestamptz := ((v_end + 1)::timestamp) at time zone 'America/Fortaleza';
  v_id uuid;
begin
  insert into public.suggestion_digests (week_start, week_end, total, drivers, passengers, by_category, pending)
  select v_start, v_end,
         count(*)::int,
         count(*) filter (where s.role = 'driver')::int,
         count(*) filter (where s.role <> 'driver')::int,
         coalesce((select jsonb_object_agg(c.category, c.n)
                     from (select category, count(*)::int n from public.improvement_suggestions
                            where created_at >= v_from and created_at < v_to group by category) c), '{}'::jsonb),
         (select count(*)::int from public.improvement_suggestions where status in ('nova', 'em_analise'))
    from public.improvement_suggestions s
   where s.created_at >= v_from and s.created_at < v_to
  on conflict (week_start) do update
     set total = excluded.total, drivers = excluded.drivers, passengers = excluded.passengers,
         by_category = excluded.by_category, pending = excluded.pending, created_at = now()
  returning id into v_id;
  return v_id;
end;
$$;
revoke execute on function public.build_suggestion_digest(date) from public, anon, authenticated;

-- painel: resumos das últimas semanas + semana atual em andamento
create or replace function public.admin_suggestion_digests()
returns table (week_start date, week_end date, total integer, drivers integer, passengers integer,
               by_category jsonb, pending integer, created_at timestamptz, current_week boolean)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_start date := date_trunc('week', (now() at time zone 'America/Fortaleza'))::date;
  v_from timestamptz := (v_start::timestamp) at time zone 'America/Fortaleza';
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select v_start, v_start + 6,
           count(*)::int,
           count(*) filter (where s.role = 'driver')::int,
           count(*) filter (where s.role <> 'driver')::int,
           coalesce((select jsonb_object_agg(c.category, c.n)
                       from (select i.category, count(*)::int n from public.improvement_suggestions i
                              where i.created_at >= v_from group by i.category) c), '{}'::jsonb),
           (select count(*)::int from public.improvement_suggestions i where i.status in ('nova', 'em_analise')),
           now(), true
      from public.improvement_suggestions s
     where s.created_at >= v_from
    union all
    select * from (
      select d.week_start, d.week_end, d.total, d.drivers, d.passengers, d.by_category, d.pending, d.created_at, false
        from public.suggestion_digests d
       order by d.week_start desc
       limit 12) x;
end;
$$;
revoke execute on function public.admin_suggestion_digests() from public, anon;
grant execute on function public.admin_suggestion_digests() to authenticated;

-- agendamento (só se o pg_cron estiver disponível; se não, o resto funciona igual)
do $do$
begin
  begin
    create extension if not exists pg_cron;
  exception when others then
    raise notice 'pg_cron indisponível: ative em Database > Extensions e rode este arquivo de novo';
    return;
  end;
  if exists (select 1 from cron.job where jobname = 'velo_resumo_sugestoes') then
    perform cron.unschedule('velo_resumo_sugestoes');
  end if;
  perform cron.schedule('velo_resumo_sugestoes', '0 11 * * 1', 'select public.build_suggestion_digest()');
end
$do$;
