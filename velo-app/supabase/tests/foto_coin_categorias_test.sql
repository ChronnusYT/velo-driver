-- Teste do Velo 23: paradas na corrida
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
grant execute on all functions in schema tst to authenticated;
update public.fare_settings set daily_selfie_mode = 'off';
insert into auth.users (id, email, raw_user_meta_data) values
 ('e0000000-0000-0000-0000-0000000000a1', 'ep1@t.com', '{"full_name":"Passageira Coin"}'),
 ('e0000000-0000-0000-0000-0000000000d1', 'ed1@t.com', '{"full_name":"Motorista Coin","role":"driver"}'),
 ('e0000000-0000-0000-0000-0000000000ad', 'ead@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = 'e0000000-0000-0000-0000-0000000000ad';
update public.drivers set status = 'approved', docs_required = false, is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{carro,xl,pet}' where id = 'e0000000-0000-0000-0000-0000000000d1';

-- ===== categorias =====
select tst.check((select count(*) from public.ride_categories where code in ('conforto','xl','pet','entrega_moto','entrega_carro') and active) = 5, '5 categorias novas ativas');

set role authenticated;
-- ===== foto de perfil =====
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
select tst.check(public.my_profile_photo() ->> 'status' = 'none', 'sem foto no começo');
select tst.fails($$select public.submit_profile_photo('outro/x.jpg')$$, 'inválida', 'não envia foto na pasta de outro');
select public.submit_profile_photo('e0000000-0000-0000-0000-0000000000a1/foto-1.jpg');
select tst.check(public.my_profile_photo() ->> 'status' = 'pending', 'foto fica em análise');
select tst.check(public.my_profile_photo() ->> 'approved_path' is null, 'foto em análise não aparece');
select tst.fails($$select public.admin_review_photo('e0000000-0000-0000-0000-0000000000a1', true)$$, 'administradores', 'usuário não aprova foto');
select tst.as_user('e0000000-0000-0000-0000-0000000000ad');
select tst.check((select count(*) from public.admin_pending_photos()) = 1, 'painel lista a foto pendente');
select tst.fails($$select public.admin_review_photo('e0000000-0000-0000-0000-0000000000a1', false)$$, 'motivo', 'recusa exige motivo');
select public.admin_review_photo('e0000000-0000-0000-0000-0000000000a1', false, 'Rosto cortado');
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
select tst.check(public.my_profile_photo() ->> 'status' = 'rejected', 'recusada');
select tst.check(public.my_profile_photo() ->> 'note' = 'Rosto cortado', 'usuário vê o motivo');
select public.submit_profile_photo('e0000000-0000-0000-0000-0000000000a1/foto-2.jpg');
select tst.as_user('e0000000-0000-0000-0000-0000000000ad');
select public.admin_review_photo('e0000000-0000-0000-0000-0000000000a1', true);
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
select tst.check(public.my_profile_photo() ->> 'approved_path' = 'e0000000-0000-0000-0000-0000000000a1/foto-2.jpg', 'foto aprovada aparece');
select tst.fails($$select photo_path from public.profiles$$, 'permission denied', 'colunas da foto não são lidas direto');

-- ===== motorista PF / MEI =====
select tst.as_user('e0000000-0000-0000-0000-0000000000d1');
select tst.check(public.my_driver_business() ->> 'person_type' = 'pf', 'padrão é pessoa física');
select tst.fails($$select public.set_driver_business('mei', '11.111.111/1111-11', 'X')$$, 'CNPJ inválido', 'CNPJ falso recusado');
select tst.fails($$select public.set_driver_business('mei', '11.222.333/0001-81', '')$$, 'nome da empresa', 'MEI exige razão social');
select public.set_driver_business('mei', '11.222.333/0001-81', 'Motorista Coin MEI');
select tst.check(public.my_driver_business() ->> 'cnpj' = '11222333000181', 'CNPJ salvo só com números');
select public.set_driver_business('pf');
select tst.check(public.my_driver_business() ->> 'cnpj' is null, 'voltar para PF limpa o CNPJ');
select public.set_driver_business('mei', '11222333000181', 'Motorista Coin MEI');

-- ===== Velo Coin =====
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
reset role;
insert into public.velo_cash_ledger (user_id, amount_cents, kind, note) values ('e0000000-0000-0000-0000-0000000000a1', 500, 'admin', 'teste');
set role authenticated;
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'pix', 'carro', '[]');
select tst.check(public.use_velo_coin((select id from public.rides where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'requested'))
                 = least(500, (select floor(fare_cents * 0.5) from public.rides where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'requested'))::int,
                 'usa até 50% da corrida em Velo Coin');
select tst.check((public.get_active_ride() ->> 'coin_used_cents')::int > 0, 'corrida ativa mostra os coins usados');
reset role;
select tst.check(public.velo_cash_balance('e0000000-0000-0000-0000-0000000000a1') >= 0, 'saldo nunca fica negativo por usar coins');
set role authenticated;
select tst.as_user('e0000000-0000-0000-0000-0000000000d1');
select tst.check((select coin_used_cents from public.list_open_rides_v6() limit 1) > 0, 'motorista vê quanto foi pago em coins');
reset role;
-- cancelar devolve
create temp table c as select coin_used_cents v, id from public.rides where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'requested';
update public.rides set status = 'cancelled', cancelled_at = now() where id = (select id from c);
select tst.check(public.velo_cash_balance('e0000000-0000-0000-0000-0000000000a1') = 500, 'cancelar devolve os coins');
select tst.check((select coin_used_cents from public.rides where id = (select id from c)) = 0, 'corrida cancelada fica sem coins');
-- corrida concluída com coins vira crédito do motorista no acerto
set role authenticated;
select tst.as_user('e0000000-0000-0000-0000-0000000000a1');
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'cash', 'carro', '[]');
select public.use_velo_coin((select id from public.rides where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'requested'));
reset role;
update public.rides set driver_id = 'e0000000-0000-0000-0000-0000000000d1', status = 'completed', completed_at = now(), accepted_at = now()
 where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'requested';
select tst.check(public.unpaid_credit('e0000000-0000-0000-0000-0000000000d1', now() - interval '1 day', now() + interval '1 day')
                 = (select coin_used_cents from public.rides where passenger_id = 'e0000000-0000-0000-0000-0000000000a1' and status = 'completed'),
                 'coins usados viram crédito do motorista no acerto');
select tst.check((select count(*) from public.velo_cash_ledger where user_id = 'e0000000-0000-0000-0000-0000000000a1' and kind = 'cashback' and note = 'Velo Coin da corrida') = 1, 'corrida concluída rende Velo Coin');
set role authenticated;
select tst.as_user('e0000000-0000-0000-0000-0000000000ad');
select tst.fails($$select public.admin_set_coin_rules(50, 50)$$, '0 a 20', 'limite de pontos por corrida');
select public.admin_set_coin_rules(3, 40);
select tst.check((select coin_max_pct from public.fare_settings where id = 1) = 40, 'painel muda o uso máximo');
select tst.check((select count(*) from public.admin_driver_business() where person_type = 'mei') = 1, 'painel vê o MEI');
reset role;
set role authenticated;
select tst.as_user('e0000000-0000-0000-0000-0000000000ad');
select tst.check((select categories from public.admin_driver_categories() where driver_id = 'e0000000-0000-0000-0000-0000000000d1') = '{carro,xl,pet}', 'painel lê as categorias do motorista');
select public.admin_set_driver_categories('e0000000-0000-0000-0000-0000000000d1', '{carro,conforto,entrega_carro}');
select tst.check((select categories from public.admin_driver_categories() where driver_id = 'e0000000-0000-0000-0000-0000000000d1') = '{carro,conforto,entrega_carro}', 'painel libera categoria nova para o motorista');
select tst.as_user('e0000000-0000-0000-0000-0000000000d1');
select tst.fails($$select * from public.admin_driver_categories()$$, 'administradores', 'motorista não lê categorias dos outros');
reset role;
