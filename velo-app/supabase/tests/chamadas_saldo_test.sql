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
 ('c0000000-0000-0000-0000-0000000000a1', 'cp1@t.com', '{"full_name":"Passageira"}'),
 ('c0000000-0000-0000-0000-0000000000d1', 'cd1@t.com', '{"full_name":"Motorista","role":"driver"}'),
 ('c0000000-0000-0000-0000-0000000000ad', 'cad@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = 'c0000000-0000-0000-0000-0000000000ad';
update public.drivers set status = 'approved', docs_required = false, is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{carro,moto}' where id = 'c0000000-0000-0000-0000-0000000000d1';

set role authenticated;
select tst.as_user('c0000000-0000-0000-0000-0000000000a1');
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'cash', 'carro', '[]');
select tst.as_user('c0000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) from public.list_open_rides_v5()) = 1, 'motorista vê a chamada');
select tst.check((select passenger_rating from public.list_open_rides_v5()) = 5.00, 'nota do passageiro na chamada');
select tst.check((select passenger_rides from public.list_open_rides_v5()) = 0, 'nº de corridas do passageiro');
select tst.check((select per_km_cents from public.list_open_rides_v5()) > 0, 'R$/km calculado');
-- preferências
select tst.check(jsonb_array_length(public.my_ride_prefs() -> 'allowed') = 2, 'prefs mostram as categorias liberadas');
select tst.fails($$select public.set_ride_prefs('{premium}', true)$$, 'não liberada', 'não escolhe categoria não liberada');
select tst.fails($$select public.set_ride_prefs('{}', true)$$, 'pelo menos', 'precisa de ao menos uma');
select public.set_ride_prefs('{moto}', true);
select tst.check((select count(*) from public.list_open_rides_v5()) = 0, 'só moto: não vê chamada de carro');
select public.set_ride_prefs('{carro,moto}', false);
select tst.check((select count(*) from public.list_open_rides_v5()) = 0, 'sem dinheiro: não vê chamada em dinheiro');
select public.set_ride_prefs('{carro,moto}', true);
select tst.check((select count(*) from public.list_open_rides_v5()) = 1, 'tudo liberado de novo');
-- destino
select public.set_driver_destination(-6.30, -35.00, 'Longe');
select tst.check((select count(*) from public.list_open_rides_v5()) = 0, 'destino em outra direção esconde a chamada');
select tst.check((public.my_ride_prefs() ->> 'dest_left_today')::int = 1, 'conta o uso do destino');
select public.set_driver_destination(-5.85, -35.20, 'Perto do shopping');
select tst.check((select on_my_way from public.list_open_rides_v5() limit 1), 'destino no caminho mostra a chamada');
select tst.fails($$select public.set_driver_destination(-5.85, -35.20, 'x')$$, '2 vezes', 'limite de 2 destinos por dia');
select public.clear_driver_destination();
select tst.check(public.my_ride_prefs() -> 'destination' = 'null'::jsonb, 'destino desligado');
-- saldo devedor: sem atraso, aceita normalmente
select tst.check((public.my_debt() ->> 'blocked')::boolean = false, 'sem atraso não bloqueia');
reset role;

-- semana antiga fechada e não acertada (R$ 150 devidos)
insert into public.weekly_statements (driver_id, week_start, commission_cents, balance_cents, status)
values ('c0000000-0000-0000-0000-0000000000d1', public.week_start_of(now()) - 14, 15000, -15000, 'open');
set role authenticated;
select tst.as_user('c0000000-0000-0000-0000-0000000000d1');
select tst.check((public.my_debt() ->> 'overdue_cents')::int = 15000, 'atraso de R$150 calculado');
select tst.check((public.my_debt() ->> 'warn')::boolean, 'modo padrão só avisa');
select tst.check((public.my_debt() ->> 'blocked')::boolean = false, 'modo aviso não bloqueia');
select tst.fails($$select public.admin_set_debt_rules('block', 10000, 3)$$, 'administradores', 'motorista não muda a regra');
select tst.as_user('c0000000-0000-0000-0000-0000000000ad');
select public.admin_set_debt_rules('block', 10000, 3, 'velo@pix.com', 'VELO');
select tst.check((select overdue_cents from public.admin_driver_debts() limit 1) = 15000, 'painel lista o atraso');
select tst.as_user('c0000000-0000-0000-0000-0000000000d1');
select tst.check((public.my_debt() ->> 'blocked')::boolean, 'modo bloquear: acima do limite bloqueia');
select tst.check(public.my_debt() ->> 'pix_key' = 'velo@pix.com', 'motorista vê a chave Pix da VELO');
select tst.fails($$select public.accept_ride((select id from public.list_open_rides_v5() limit 1))$$, 'DEBITO_LIMITE', 'não aceita corrida com atraso');
reset role;
update public.weekly_statements set status = 'settled' where driver_id = 'c0000000-0000-0000-0000-0000000000d1';
set role authenticated;
select tst.as_user('c0000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.list_open_rides_v5() limit 1));
select tst.check(true, 'depois de acertar, aceita normalmente');
reset role;
update public.fare_settings set debt_mode = 'warn';
select tst.check(position('pref_accept_cash' in pg_get_functiondef('public.notify_ride_change()'::regprocedure)) > 0, 'aviso de nova corrida respeita as preferências');
