-- Teste das notificações (Velo 06). Roda num Postgres local com o stub de
-- auth e um stub de net.http_post que grava as chamadas em net.calls.
\set ON_ERROR_STOP 1

-- testes antigos: selfie do dia desligada (Velo 20 tem teste próprio)
do $$ begin
  if exists (select 1 from pg_attribute where attrelid = 'public.fare_settings'::regclass and attname = 'daily_selfie_mode') then
    update public.fare_settings set daily_selfie_mode = 'off';
  end if;
end $$;

set client_min_messages = notice;

create schema if not exists tst;
grant usage on schema tst to authenticated, anon;
create or replace function tst.as_user(p uuid) returns void language sql as
$$ select set_config('request.jwt.claim.sub', coalesce(p::text, ''), false) $$;
create or replace function tst.expect_error(p_sql text, p_fragment text) returns void
language plpgsql as $$
begin
  begin execute p_sql;
  exception when others then
    if position(lower(p_fragment) in lower(sqlerrm)) = 0 then
      raise exception 'FALHOU: erro inesperado em [%]: %', p_sql, sqlerrm; end if;
    raise notice 'ok (bloqueado): %', left(p_sql, 70); return;
  end;
  raise exception 'FALHOU: deveria ter dado erro: %', p_sql;
end $$;
create or replace function tst.check(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok: %', p_msg;
end $$;
grant execute on all functions in schema tst to authenticated, anon;

truncate net.calls;

insert into auth.users (id, email, raw_user_meta_data) values
 ('10000000-0000-0000-0000-0000000000a1', 'np@t.com', '{"full_name":"Pedro Passageiro"}'),
 ('10000000-0000-0000-0000-0000000000d1', 'n1@t.com', '{"full_name":"Davi Perto","role":"driver"}'),
 ('10000000-0000-0000-0000-0000000000d2', 'n2@t.com', '{"full_name":"Edu SemToken","role":"driver"}'),
 ('10000000-0000-0000-0000-0000000000d3', 'n3@t.com', '{"full_name":"Fabi Longe","role":"driver"}'),
 ('10000000-0000-0000-0000-0000000000d4', 'n4@t.com', '{"full_name":"Gil Offline","role":"driver"}');

update public.drivers set status = 'approved' where id::text like '10000000-%';
insert into public.vehicles (driver_id, plate, model, color, year)
select id, 'TST' || right(id::text, 4), 'Onix', 'Prata', 2022 from public.drivers where id::text like '10000000-%';

-- motoristas de teste: dispensados da regra de documentos (Velo 16)
do $$ begin update public.drivers set docs_required = false; exception when undefined_column then null; end $$;
set role authenticated;

-- tokens
select tst.as_user('10000000-0000-0000-0000-0000000000a1');
select tst.expect_error($$select public.set_push_token('token-falso')$$, 'inválido');
select public.set_push_token('ExponentPushToken[PAX111]');
select tst.expect_error($$select push_token from public.profiles$$, 'permission denied');

select tst.as_user('10000000-0000-0000-0000-0000000000d1');
select public.set_push_token('ExponentPushToken[DRV111]');
select public.set_driver_online(true, -5.7950, -35.2110);

select tst.as_user('10000000-0000-0000-0000-0000000000d2');
select public.set_driver_online(true, -5.7960, -35.2120);

select tst.as_user('10000000-0000-0000-0000-0000000000d3');
select public.set_push_token('ExponentPushToken[DRV333]');
select public.set_driver_online(true, -5.19, -37.34);

select tst.as_user('10000000-0000-0000-0000-0000000000d4');
select public.set_push_token('ExponentPushToken[DRV444]');
select public.set_driver_online(true, -5.7955, -35.2115);
select public.set_driver_online(false);

-- nova corrida
select tst.as_user('10000000-0000-0000-0000-0000000000a1');
select public.request_ride(-5.7945, -35.2110, 'Av. Roberto Freire, 100, Ponta Negra', -5.8400, -35.2000, 'Midway Mall');

reset role;
select tst.check((select count(*) from net.calls) = 1, 'uma chamada ao Expo Push para a corrida nova');
select tst.check((select url from net.calls order by id desc limit 1) = 'https://exp.host/--/api/v2/push/send', 'chamada vai para o Expo Push');
select tst.check((select jsonb_array_length(body) from net.calls order by id desc limit 1) = 1,
                 'só 1 motorista avisado (perto, online, com token)');
select tst.check((select body->0->>'to' from net.calls order by id desc limit 1) = 'ExponentPushToken[DRV111]', 'avisou o motorista certo');
select tst.check((select body->0->>'title' from net.calls order by id desc limit 1) like 'VELO Carro · R$ %,%', 'título com categoria e valor em reais');
select tst.check((select body->0->>'body' from net.calls order by id desc limit 1) like 'Embarque a %km: Av. Roberto Freire → %', 'texto com distância, embarque e destino');
select tst.check((select body->0->>'channelId' from net.calls order by id desc limit 1) = 'corridas', 'canal de som "corridas"');

-- aceite avisa o passageiro
set role authenticated;
select tst.as_user('10000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.rides where status = 'requested' and passenger_id = '10000000-0000-0000-0000-0000000000a1'));
reset role;
select tst.check((select body->0->>'to' from net.calls order by id desc limit 1) = 'ExponentPushToken[PAX111]', 'passageiro avisado do aceite');
select tst.check((select body->0->>'title' from net.calls order by id desc limit 1) = 'Davi Perto aceitou sua corrida', 'título do aceite com nome do motorista');
select tst.check((select body->0->>'body' from net.calls order by id desc limit 1) like 'Onix Prata · TST%', 'aceite mostra carro e placa');

-- avançar status não gera push extra
set role authenticated;
select tst.as_user('10000000-0000-0000-0000-0000000000d1');
select public.cancel_ride((select id from public.rides where driver_id = auth.uid() and status = 'accepted'));
reset role;
select tst.check((select count(*) from net.calls) = 3, 'desistência devolve a corrida e avisa motoristas de novo');

-- token trocado de conta sai da conta anterior
set role authenticated;
select tst.as_user('10000000-0000-0000-0000-0000000000d3');
select public.set_push_token('ExponentPushToken[DRV111]');
reset role;
select tst.check((select push_token from public.profiles where id = '10000000-0000-0000-0000-0000000000d1') is null,
                 'mesmo celular em outra conta: token sai da conta anterior');

-- sem motoristas: nenhuma chamada
update public.drivers set is_online = false where id::text like '10000000-%';
truncate net.calls;
set role authenticated;
select tst.as_user('10000000-0000-0000-0000-0000000000a1');
select public.cancel_ride((select id from public.rides where passenger_id = auth.uid() and status = 'requested'));
select public.request_ride(-5.7945, -35.2110, 'X', -5.8400, -35.2000, 'Y');
reset role;
select tst.check((select count(*) from net.calls) = 0, 'sem motorista por perto não chama o Expo');

select 'TODOS OS TESTES DE NOTIFICAÇÃO PASSARAM' as resultado;
