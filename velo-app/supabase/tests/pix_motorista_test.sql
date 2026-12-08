-- Teste do Velo 19: chave Pix do motorista e privacidade
\set ON_ERROR_STOP 1

-- testes antigos: selfie do dia desligada (Velo 20 tem teste próprio)
do $$ begin
  if exists (select 1 from pg_attribute where attrelid = 'public.fare_settings'::regclass and attname = 'daily_selfie_mode') then
    update public.fare_settings set daily_selfie_mode = 'off';
  end if;
end $$;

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
 ('70000000-0000-0000-0000-0000000000d1', 'pd@t.com', '{"full_name":"Pix Motorista","role":"driver"}'),
 ('70000000-0000-0000-0000-0000000000a1', 'pp@t.com', '{"full_name":"Pix Passageira"}'),
 ('70000000-0000-0000-0000-0000000000a2', 'po@t.com', '{"full_name":"Outro Passageiro"}');

set role authenticated;
select tst.as_user('70000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.set_pix_key('cpf', '123', 'Fulano')$$, '11 números', 'CPF curto recusado');
select tst.fails($$select public.set_pix_key('email', 'x@', 'Fulano')$$, 'inválido', 'e-mail inválido recusado');
select tst.fails($$select public.set_pix_key('celular', '84999990000', 'A')$$, 'titular', 'nome do titular obrigatório');
select public.set_pix_key('celular', '(84) 99999-0000', 'Pix Motorista');
select tst.check((public.my_pix_key() ->> 'key') = '+5584999990000', 'celular normalizado com +55');
select tst.fails($$select pix_key from public.drivers$$, 'permission denied', 'chave Pix não sai pela tabela');

select tst.as_user('70000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.set_pix_key('cpf', '12345678901', 'X Y')$$, 'não é de motorista', 'passageiro não cadastra chave');
select tst.check(public.my_pix_key() is null, 'passageiro não tem chave');

-- corrida em Pix: passageiro vê a chave; corrida em dinheiro: não vê
reset role;
update public.drivers set status = 'approved', is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now() where id = '70000000-0000-0000-0000-0000000000d1';
insert into public.rides (passenger_id, driver_id, status, origin_lat, origin_lng, origin_address,
                          dest_lat, dest_lng, dest_address, distance_km, est_minutes, fare_cents, commission_cents, payment_method)
values ('70000000-0000-0000-0000-0000000000a1', '70000000-0000-0000-0000-0000000000d1', 'in_progress',
        -5.80, -35.21, 'A', -5.83, -35.20, 'B', 4, 10, 1500, 225, 'pix');
set role authenticated;
select tst.as_user('70000000-0000-0000-0000-0000000000a1');
select tst.check((public.get_active_ride() -> 'driver' -> 'pix' ->> 'key') = '+5584999990000', 'passageiro da corrida em Pix vê a chave');
select tst.as_user('70000000-0000-0000-0000-0000000000a2');
select tst.check(public.get_active_ride() is null, 'outro passageiro não vê nada');
reset role;
update public.rides set payment_method = 'cash' where passenger_id = '70000000-0000-0000-0000-0000000000a1';
set role authenticated;
select tst.as_user('70000000-0000-0000-0000-0000000000a1');
select tst.check((public.get_active_ride() -> 'driver' -> 'pix') = 'null'::jsonb or (public.get_active_ride() -> 'driver' -> 'pix') is null, 'corrida em dinheiro não mostra chave');

-- "Não pagou" vale para Pix
reset role;
update public.rides set payment_method = 'pix', status = 'completed', completed_at = now()
 where passenger_id = '70000000-0000-0000-0000-0000000000a1';
set role authenticated;
select tst.as_user('70000000-0000-0000-0000-0000000000d1');
select public.report_unpaid((select id from public.rides where passenger_id = '70000000-0000-0000-0000-0000000000a1'));
reset role;
select tst.check((select count(*) from public.unpaid_reports where passenger_id = '70000000-0000-0000-0000-0000000000a1') = 1, 'não pagou registrado em corrida Pix');
