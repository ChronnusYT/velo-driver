-- Teste do Velo 39: cartão na maquininha, dados do motorista e calote com Velo Coin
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
update public.fare_settings set daily_selfie_mode = 'off';
insert into auth.users (id, email, raw_user_meta_data) values
 ('f0000000-0000-0000-0000-0000000000a1', 'fp1@t.com', '{"full_name":"Passageira Cartao"}'),
 ('f0000000-0000-0000-0000-0000000000d1', 'fd1@t.com', '{"full_name":"Motorista Maquininha","role":"driver"}'),
 ('f0000000-0000-0000-0000-0000000000d2', 'fd2@t.com', '{"full_name":"Motorista Sem Maquina","role":"driver"}');
update public.drivers set status = 'approved', docs_required = false, is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{carro}'
 where id in ('f0000000-0000-0000-0000-0000000000d1', 'f0000000-0000-0000-0000-0000000000d2');
insert into public.vehicles (driver_id, plate, model, color, year)
values ('f0000000-0000-0000-0000-0000000000d1', 'ABC1D23', 'Argo', 'Branco', 2022);

-- funções de pedir corrida aceitam cartão
select tst.check(position('''card''' in pg_get_functiondef('public.request_ride_v3'::regproc)) > 0, 'request_ride_v3 aceita cartão');
select tst.check(position('''card''' in pg_get_functiondef('public.request_ride_v2'::regproc)) > 0, 'request_ride_v2 aceita cartão');
select tst.check(position('coin_used_cents' in pg_get_functiondef('public.report_unpaid(uuid)'::regprocedure)) > 0, 'calote desconta Velo Coin');

set role authenticated;
-- maquininha começa desligada
select tst.as_user('f0000000-0000-0000-0000-0000000000d1');
select tst.check((public.my_ride_prefs() ->> 'accept_card')::boolean = false, 'maquininha começa desligada');
select tst.as_user('f0000000-0000-0000-0000-0000000000a1');
select tst.check(public.card_drivers_nearby(-5.80, -35.21) = 0, 'sem motorista com maquininha por perto');

select tst.as_user('f0000000-0000-0000-0000-0000000000d1');
select public.set_ride_prefs_v2('{carro}', true, true);
select tst.check((public.my_ride_prefs() ->> 'accept_card')::boolean, 'motorista marca "tenho maquininha"');
select tst.as_user('f0000000-0000-0000-0000-0000000000a1');
select tst.check(public.card_drivers_nearby(-5.80, -35.21) = 1, 'passageiro vê 1 motorista com maquininha');

-- pedido em cartão
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'card', 'carro', '[]');
select tst.check((select payment_method from public.rides where passenger_id = 'f0000000-0000-0000-0000-0000000000a1') = 'card', 'corrida salva como cartão');
select tst.fails($$select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'boleto', 'carro', '[]')$$, 'pagamento', 'forma de pagamento inventada recusada');

select tst.as_user('f0000000-0000-0000-0000-0000000000d2');
select tst.check((select count(*) from public.list_open_rides_v6() where payment_method = 'card') = 0, 'sem maquininha: não vê corrida em cartão');
select tst.as_user('f0000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) from public.list_open_rides_v6() where payment_method = 'card') = 1, 'com maquininha: vê corrida em cartão');

-- aceita e o passageiro vê os dados completos
select public.accept_ride((select id from public.list_open_rides_v6() limit 1));
select tst.as_user('f0000000-0000-0000-0000-0000000000a1');
select tst.check((public.get_active_ride() -> 'driver' ->> 'rides') is not null, 'passageiro vê nº de corridas do motorista');
select tst.check((public.get_active_ride() -> 'driver' ->> 'rating_count') is not null, 'passageiro vê nº de avaliações');
select tst.check((public.get_active_ride() -> 'driver' -> 'vehicle' ->> 'year') = '2022', 'passageiro vê o ano do carro');
select tst.check((public.get_active_ride() -> 'driver' ->> 'since') is not null, 'passageiro vê desde quando o motorista está na VELO');
select tst.check((public.get_active_ride() -> 'driver' ->> 'phone_masked')::boolean, 'telefone do motorista continua mascarado para o passageiro');

-- calote em cartão com Velo Coin cobra só o que faltou
reset role;
insert into public.velo_cash_ledger (user_id, amount_cents, kind, note) values ('f0000000-0000-0000-0000-0000000000a1', 300, 'admin', 'teste');
update public.rides set coin_used_cents = 300, status = 'completed', completed_at = now()
 where passenger_id = 'f0000000-0000-0000-0000-0000000000a1';
insert into public.velo_cash_ledger (user_id, ride_id, amount_cents, kind, note)
select passenger_id, id, -300, 'coin_payment', 'teste' from public.rides where passenger_id = 'f0000000-0000-0000-0000-0000000000a1';
set role authenticated;
select tst.as_user('f0000000-0000-0000-0000-0000000000d1');
select public.report_unpaid((select id from public.rides where passenger_id = 'f0000000-0000-0000-0000-0000000000a1'));
reset role;
select tst.check(
  (select -amount_cents from public.velo_cash_ledger where kind = 'unpaid_charge' and user_id = 'f0000000-0000-0000-0000-0000000000a1')
  = (select fare_cents - 300 from public.rides where passenger_id = 'f0000000-0000-0000-0000-0000000000a1'),
  'calote cobra só a parte que não foi paga com Velo Coin');
