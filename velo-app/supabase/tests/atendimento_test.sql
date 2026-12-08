-- Teste do Velo 22: atendimento humanizado
\set ON_ERROR_STOP 1
create schema if not exists tst;
grant usage on schema tst to authenticated, anon;
create or replace function tst.as_user(p uuid) returns void language sql as
$$ select set_config('request.jwt.claim.sub', coalesce(p::text, ''), false) $$;
create or replace function tst.check(p_cond boolean, p_msg text) returns void language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok: %', p_msg;
end $$;
create or replace function tst.fails(p_sql text, p_frag text, p_msg text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if position(lower(p_frag) in lower(sqlerrm)) = 0 then raise exception 'FALHOU: % (erro: %)', p_msg, sqlerrm; end if;
    raise notice 'ok: %', p_msg; return;
  end;
  raise exception 'FALHOU: deveria bloquear: %', p_msg;
end $$;
grant execute on all functions in schema tst to authenticated;

insert into auth.users (id, email, raw_user_meta_data) values
 ('a0000000-0000-0000-0000-0000000000a1', 's1@t.com', '{"full_name":"Cliente Um"}'),
 ('a0000000-0000-0000-0000-0000000000a2', 's2@t.com', '{"full_name":"Cliente Dois"}'),
 ('a0000000-0000-0000-0000-0000000000ad', 'sa@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = 'a0000000-0000-0000-0000-0000000000ad';

set role authenticated;
select tst.as_user('a0000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.support_send('   ')$$, 'Escreva', 'mensagem vazia recusada');
select public.support_send('Olá, esqueci um guarda-chuva no carro');
select public.support_send('Corrida de hoje às 10h');
select tst.check(jsonb_array_length(public.support_my_messages() -> 'messages') = 2, 'usuário vê as próprias mensagens');
select tst.fails($$select * from public.support_messages$$, 'permission denied', 'tabela não é lida direto');
select tst.fails($$select * from public.admin_support_threads()$$, 'administradores', 'usuário não vê o painel');

select tst.as_user('a0000000-0000-0000-0000-0000000000a2');
select tst.check(jsonb_array_length(public.support_my_messages() -> 'messages') = 0, 'outro usuário não vê a conversa');

select tst.as_user('a0000000-0000-0000-0000-0000000000ad');
select tst.check((select unread_agent from public.admin_support_threads() limit 1) = 2, 'painel mostra 2 não lidas');
select tst.check((select count(*) from public.admin_support_messages((select id from public.admin_support_threads() limit 1))) = 2, 'painel lê a conversa');
select tst.check((select unread_agent from public.admin_support_threads() limit 1) = 0, 'ler zera as não lidas');
select tst.fails($$select public.admin_support_reply((select id from public.admin_support_threads() limit 1), 'Oi', '')$$, 'nome', 'resposta exige o nome de quem atende');
select public.admin_support_reply((select id from public.admin_support_threads() limit 1), 'Oi! Já falei com o motorista, ele vai te devolver.', 'Ana');

select tst.as_user('a0000000-0000-0000-0000-0000000000a1');
select tst.check(public.support_unread() = 1, 'usuário tem 1 resposta não lida');
select tst.check((public.support_my_messages() -> 'messages' -> 2 ->> 'agent_name') = 'Ana', 'resposta assinada por Ana');
select tst.check(public.support_unread() = 0, 'abrir zera as não lidas');
reset role;
