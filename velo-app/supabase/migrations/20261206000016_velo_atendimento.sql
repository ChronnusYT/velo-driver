-- Velo 22 - Atendimento humanizado (chat com a equipe VELO)
-- Pode rodar mais de uma vez.
--
-- Motorista ou passageiro escreve em "Fale com a VELO" no app. A conversa aparece no
-- painel (Atendimento), uma pessoa da equipe responde assinando com o próprio nome,
-- e o usuário recebe notificação. Uma conversa por usuário (histórico contínuo).

create table if not exists public.support_threads (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null unique references public.profiles (id) on delete cascade,
  status          text not null default 'open' check (status in ('open', 'closed')),
  last_message_at timestamptz not null default now(),
  last_preview    text,
  unread_user     integer not null default 0,
  unread_agent    integer not null default 0,
  created_at      timestamptz not null default now()
);

create table if not exists public.support_messages (
  id         uuid primary key default gen_random_uuid(),
  thread_id  uuid not null references public.support_threads (id) on delete cascade,
  from_agent boolean not null default false,
  agent_name text,
  body       text not null check (length(body) between 1 and 1000),
  created_at timestamptz not null default now()
);
create index if not exists support_messages_thread on public.support_messages (thread_id, created_at);

alter table public.support_threads enable row level security;
alter table public.support_messages enable row level security;
revoke all on public.support_threads, public.support_messages from anon, authenticated;
-- acesso só pelas funções abaixo

-- usuário envia mensagem
create or replace function public.support_send(p_body text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_body text := trim(coalesce(p_body, ''));
  v_thread uuid;
begin
  if v_uid is null then raise exception 'Entre na sua conta'; end if;
  if length(v_body) = 0 then raise exception 'Escreva sua mensagem'; end if;
  if length(v_body) > 1000 then raise exception 'Mensagem muito longa (máx. 1000 letras)'; end if;
  insert into public.support_threads (user_id) values (v_uid)
  on conflict (user_id) do nothing;
  select id into v_thread from public.support_threads where user_id = v_uid;
  if (select count(*) from public.support_messages
       where thread_id = v_thread and not from_agent and created_at > now() - interval '1 hour') >= 40 then
    raise exception 'Muitas mensagens seguidas. Aguarde a resposta da equipe';
  end if;
  insert into public.support_messages (thread_id, body) values (v_thread, v_body);
  update public.support_threads
     set status = 'open', last_message_at = now(), last_preview = left(v_body, 120),
         unread_agent = unread_agent + 1
   where id = v_thread;
end;
$$;

-- usuário lê a própria conversa (zera o contador de não lidas)
create or replace function public.support_my_messages()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  t public.support_threads;
begin
  select * into t from public.support_threads where user_id = auth.uid();
  if not found then return jsonb_build_object('status', null, 'messages', '[]'::jsonb); end if;
  update public.support_threads set unread_user = 0 where id = t.id;
  return jsonb_build_object(
    'status', t.status,
    'messages', coalesce((
      select jsonb_agg(jsonb_build_object('id', m.id, 'from_agent', m.from_agent, 'agent_name', m.agent_name,
                                          'body', m.body, 'created_at', m.created_at) order by m.created_at)
        from (select * from public.support_messages where thread_id = t.id order by created_at desc limit 200) m
    ), '[]'::jsonb));
end;
$$;

create or replace function public.support_unread()
returns integer
language sql stable security definer set search_path = ''
as $$ select coalesce((select unread_user from public.support_threads where user_id = auth.uid()), 0) $$;

-- painel
create or replace function public.admin_support_threads()
returns table (id uuid, user_id uuid, name text, phone text, role text, status text,
               last_message_at timestamptz, last_preview text, unread_agent integer)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select t.id, t.user_id, p.full_name, p.phone, p.role, t.status, t.last_message_at, t.last_preview, t.unread_agent
      from public.support_threads t join public.profiles p on p.id = t.user_id
     order by (t.status = 'open') desc, t.last_message_at desc
     limit 300;
end;
$$;

create or replace function public.admin_support_messages(p_thread uuid)
returns table (id uuid, from_agent boolean, agent_name text, body text, created_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.support_threads set unread_agent = 0 where support_threads.id = p_thread;
  return query
    select m.id, m.from_agent, m.agent_name, m.body, m.created_at
      from public.support_messages m where m.thread_id = p_thread
     order by m.created_at;
end;
$$;

create or replace function public.admin_support_reply(p_thread uuid, p_body text, p_agent_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_body text := trim(coalesce(p_body, ''));
  v_agent text := nullif(trim(coalesce(p_agent_name, '')), '');
  v_user uuid;
  v_token text;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  if length(v_body) = 0 then raise exception 'Escreva a resposta'; end if;
  if v_agent is null then raise exception 'Informe seu nome para assinar o atendimento'; end if;
  select user_id into v_user from public.support_threads where id = p_thread;
  if v_user is null then raise exception 'Conversa não encontrada'; end if;

  insert into public.support_messages (thread_id, from_agent, agent_name, body)
  values (p_thread, true, left(v_agent, 40), left(v_body, 1000));
  update public.support_threads
     set last_message_at = now(), last_preview = left(v_body, 120), unread_user = unread_user + 1
   where id = p_thread;

  -- avisa o usuário (aviso curto no canal privado + notificação no celular)
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is not null then
    begin
      execute 'select realtime.send($1, $2, $3, true)'
        using jsonb_build_object('thread', p_thread), 'support', 'u:' || v_user::text;
    exception when others then null;
    end;
  end if;
  select push_token into v_token from public.profiles where id = v_user;
  if v_token is not null and to_regprocedure('public.send_expo_push(jsonb)') is not null then
    perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
      'to', v_token,
      'title', left(v_agent, 40) || ', da equipe VELO',
      'body', left(v_body, 120),
      'sound', 'default',
      'priority', 'high',
      'channelId', 'corridas',
      'data', jsonb_build_object('type', 'support')
    )));
  end if;
end;
$$;

create or replace function public.admin_support_close(p_thread uuid)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.support_threads set status = 'closed', unread_agent = 0 where id = p_thread;
end;
$$;

revoke execute on function public.support_send(text) from public, anon;
revoke execute on function public.support_my_messages() from public, anon;
revoke execute on function public.support_unread() from public, anon;
revoke execute on function public.admin_support_threads() from public, anon;
revoke execute on function public.admin_support_messages(uuid) from public, anon;
revoke execute on function public.admin_support_reply(uuid, text, text) from public, anon;
revoke execute on function public.admin_support_close(uuid) from public, anon;
grant execute on function public.support_send(text) to authenticated;
grant execute on function public.support_my_messages() to authenticated;
grant execute on function public.support_unread() to authenticated;
grant execute on function public.admin_support_threads() to authenticated;
grant execute on function public.admin_support_messages(uuid) to authenticated;
grant execute on function public.admin_support_reply(uuid, text, text) to authenticated;
grant execute on function public.admin_support_close(uuid) to authenticated;
