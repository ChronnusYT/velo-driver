-- Teste do Velo 13: Velo Cash, calote e cancelamento.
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
create or replace function tst.fails(p_sql text, p_msg text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise notice 'ok: % (erro esperado: %)', p_msg, sqlerrm; return; end;
  raise exception 'FALHOU: % (deveria dar erro)', p_msg;
end $$;
grant execute on all functions in schema tst to authenticated, anon;

insert into auth.users (id, email, raw_user_meta_data) values
 ('60000000-0000-0000-0000-0000000000a1', 'a@t.com', '{"full_name":"Ana"}'),
 ('60000000-0000-0000-0000-0000000000d1', 'd@t.com', '{"full_name":"Davi","role":"driver"}'),
 ('60000000-0000-0000-0000-0000000000d2', 'e@t.com', '{"full_name":"Edu","role":"driver"}'),
 ('60000000-0000-0000-0000-0000000000f1', 'x@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '60000000-0000-0000-0000-0000000000f1';
update public.drivers set status = 'approved';
insert into public.vehicles (driver_id, plate, model, color, year) values
 ('60000000-0000-0000-0000-0000000000d1', 'CAR0001', 'HB20', 'Branco', 2021),
 ('60000000-0000-0000-0000-0000000000d2', 'CAR0002', 'Onix', 'Prata', 2022);

create or replace function tst.ride(p_pay text) returns uuid language plpgsql as $$
declare v uuid;
begin
  perform tst.as_user('60000000-0000-0000-0000-0000000000a1');
  perform public.request_ride(-5.80, -35.21, 'A', -5.85, -35.21, 'B', p_pay);
  select id into v from public.rides where status = 'requested' order by created_at desc limit 1;
  perform tst.as_user('60000000-0000-0000-0000-0000000000d1');
  perform public.accept_ride(v);
  return v;
end $$;
create or replace function tst.finish(p uuid) returns void language plpgsql as $$
begin
  perform tst.as_user('60000000-0000-0000-0000-0000000000d1');
  perform public.advance_ride(p); perform public.advance_ride(p); perform public.advance_ride(p);
end $$;
grant execute on all functions in schema tst to authenticated;

set role authenticated;
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.80, -35.21);

-- corrida 1 (Pix) gera Velo Cash
create temp table t (k text, id uuid); grant all on t to authenticated;
insert into t select 'r1', tst.ride('pix');
select tst.finish((select id from t where k='r1'));
select tst.as_user('60000000-0000-0000-0000-0000000000a1');
select tst.check(((public.my_velo_cash())->>'balance_cents')::int > 0, 'corrida concluída dá Velo Cash');
create temp table b (v int); grant all on b to authenticated;
insert into b select ((public.my_velo_cash())->>'balance_cents')::int;

-- cancelar com motivo: motorista devolve à fila; "não apareceu" exige ter chegado
insert into t select 'r2', tst.ride('cash');
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.cancel_ride_v2((select id from t where k='r2'), 'passageiro_nao_apareceu')$$, 'não apareceu só depois de chegar');
select public.cancel_ride_v2((select id from t where k='r2'), 'Problema no carro');
select tst.check((select status = 'requested' and driver_id is null from public.rides where id = (select id from t where k='r2')), 'desistência devolve a corrida à fila');
select public.accept_ride((select id from t where k='r2'));
select public.advance_ride((select id from t where k='r2'));
select public.cancel_ride_v2((select id from t where k='r2'), 'passageiro_nao_apareceu');
select tst.check((select status = 'cancelled' and cancel_reason = 'Passageiro não apareceu' from public.rides where id = (select id from t where k='r2')), 'não comparecimento encerra a corrida');

-- corrida 3 em dinheiro: calote
insert into t select 'r3', tst.ride('cash');
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.report_unpaid((select id from t where k='r3'))$$, 'só avisa depois de finalizar');
select tst.finish((select id from t where k='r3'));
select tst.as_user('60000000-0000-0000-0000-0000000000d2');
select tst.fails($$select public.report_unpaid((select id from t where k='r3'))$$, 'outro motorista não marca calote');
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
-- antes do Velo 19, corrida Pix não tinha "não pagou"; depois passa a ter (testado em pix_motorista_test)
do $$ begin
  if not exists (select 1 from pg_attribute where attrelid = 'public.drivers'::regclass and attname = 'pix_key' and not attisdropped) then
    perform tst.fails($q$select public.report_unpaid((select id from t where k='r1'))$q$, 'corrida Pix não tem calote');
  end if;
end $$;
select public.report_unpaid((select id from t where k='r3'));
select tst.fails($$select public.report_unpaid((select id from t where k='r3'))$$, 'não marca duas vezes');
select tst.check((select covered_cents > 0 and covered_cents < fare_cents from public.unpaid_reports), 'Velo Cash cobre uma parte');

select tst.as_user('60000000-0000-0000-0000-0000000000a1');
select tst.check(((public.my_velo_cash())->>'balance_cents')::int < 0, 'passageiro fica com pendência');
select tst.fails($$select public.request_ride(-5.80, -35.21, 'A', -5.85, -35.21, 'B', 'pix')$$, 'com pendência não pede corrida');
select tst.check(jsonb_array_length(public.my_velo_cash()->'open_reports') = 1, 'passageiro vê a cobrança aberta');

-- acerto do motorista inclui coberto + comissão perdoada
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.check(((public.my_week_preview())->>'adjustments_cents')::int =
  (select covered_cents + waived_commission_cents from public.unpaid_reports), 'acerto credita o motorista');

-- equipe registra Pix da pendência: vai para o motorista
select tst.as_user('60000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.admin_add_velo_cash('60000000-0000-0000-0000-0000000000a1', 10000, 'admin', 'x')$$, 'passageiro não se dá saldo');
select tst.as_user('60000000-0000-0000-0000-0000000000f1');
select public.admin_add_velo_cash('60000000-0000-0000-0000-0000000000a1', 5000, 'debt_payment', 'Pix recebido');
select tst.check((select recovered_cents = fare_cents - covered_cents from public.unpaid_reports), 'pagamento da pendência vai para o motorista');
select tst.as_user('60000000-0000-0000-0000-0000000000a1');
select tst.check(((public.my_velo_cash())->>'balance_cents')::int >= 0, 'pendência quitada');

-- contestação e estorno
select public.dispute_unpaid((select id from t where k='r3'), 'Paguei em dinheiro na hora, tenho testemunha');
select tst.check((select status = 'disputed' from public.unpaid_reports), 'passageiro contesta');
create temp table b2 (v int); grant all on b2 to authenticated;
insert into b2 select ((public.my_velo_cash())->>'balance_cents')::int;
select tst.as_user('60000000-0000-0000-0000-0000000000f1');
select public.admin_resolve_unpaid((select id from public.unpaid_reports), false, 'Passageiro comprovou');
select tst.as_user('60000000-0000-0000-0000-0000000000a1');
select tst.check(((public.my_velo_cash())->>'balance_cents')::int = (select v from b2) + (select fare_cents from public.unpaid_reports), 'estorno devolve o valor');
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.check(((public.my_week_preview())->>'adjustments_cents')::int = 0, 'cobrança recusada não credita o motorista');

-- chegando ao destino: avisa uma vez
reset role;
insert into public.velo_cash_ledger (user_id, amount_cents, kind) values ('60000000-0000-0000-0000-0000000000a1', 100000, 'admin');
set role authenticated;
insert into t select 'r4', tst.ride('pix');
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select public.advance_ride((select id from t where k='r4'));
select public.advance_ride((select id from t where k='r4'));
select public.update_driver_location(-5.80, -35.21);
select tst.check((select near_dest_at is null from public.rides where id = (select id from t where k='r4')), 'longe do destino: sem aviso');
select public.update_driver_location(-5.8485, -35.21);
select tst.check((select near_dest_at is not null from public.rides where id = (select id from t where k='r4')), 'a 400 m do destino: aviso de pertences');
