-- Teste do Velo 52: recibo da corrida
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
 ('b5000000-0000-0000-0000-0000000000a1', 'rp1@t.com', '{"full_name":"Maria Souza"}'),
 ('b5000000-0000-0000-0000-0000000000a2', 'rp2@t.com', '{"full_name":"Intrusa Teste"}'),
 ('b5000000-0000-0000-0000-0000000000d1', 'rd1@t.com', '{"full_name":"Jose Lima","role":"driver"}');
update public.drivers set status = 'approved', docs_required = false, is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{carro}'
 where id = 'b5000000-0000-0000-0000-0000000000d1';
insert into public.vehicles (driver_id, plate, model, color) values ('b5000000-0000-0000-0000-0000000000d1', 'REC1B23', 'Onix', 'Prata');

set role authenticated;
select tst.as_user('b5000000-0000-0000-0000-0000000000a1');
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'pix', 'carro', '[]');
select tst.as_user('b5000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.list_open_rides_v6() limit 1));
reset role;
update public.rides set status = 'completed', completed_at = now(), started_at = now() - interval '12 minutes'
 where passenger_id = 'b5000000-0000-0000-0000-0000000000a1';
set role authenticated;

select tst.as_user('b5000000-0000-0000-0000-0000000000a1');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) ->> 'role' = 'passenger', 'passageira vê o recibo como passageira');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) -> 'other' ->> 'name' = 'Jose', 'passageira vê só o primeiro nome do motorista');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) -> 'other' -> 'vehicle' ->> 'plate' = 'REC1B23', 'passageira vê o carro e a placa');
select tst.check((public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) ->> 'coin_earned_cents')::int >= 0, 'passageira vê o Velo Coin ganho');

select tst.as_user('b5000000-0000-0000-0000-0000000000d1');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) ->> 'role' = 'driver', 'motorista vê o recibo como motorista');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) -> 'other' ->> 'name' = 'Maria', 'motorista vê só o primeiro nome da passageira');
select tst.check((public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) ->> 'commission_pct')::numeric > 0, 'motorista vê o % da taxa VELO');
select tst.check(public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1')) -> 'other' -> 'vehicle' is null, 'motorista não recebe dados de carro da passageira');

select tst.as_user('b5000000-0000-0000-0000-0000000000a2');
select tst.fails($$select public.ride_receipt((select id from public.rides where passenger_id = 'b5000000-0000-0000-0000-0000000000a1'))$$, 'não encontrada', 'quem não participou não lê o recibo');
reset role;
