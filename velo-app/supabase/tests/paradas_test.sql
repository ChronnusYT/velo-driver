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

-- selfie do dia desligada neste teste
update public.fare_settings set daily_selfie_mode = 'off';
insert into auth.users (id, email, raw_user_meta_data) values
 ('b0000000-0000-0000-0000-0000000000a1', 'pp1@t.com', '{"full_name":"Passageira"}'),
 ('b0000000-0000-0000-0000-0000000000d1', 'pd1@t.com', '{"full_name":"Motorista","role":"driver"}');
update public.drivers set status = 'approved', docs_required = false, is_online = true, lat = -5.80, lng = -35.21,
       location_updated_at = now() where id = 'b0000000-0000-0000-0000-0000000000d1';

set role authenticated;
select tst.as_user('b0000000-0000-0000-0000-0000000000a1');
-- sem paradas = mesmo preço da versão antiga
select tst.check((select fare_cents from public.estimate_fares_v3(-5.80, -35.21, -5.84, -35.20, '[]') where category = 'carro')
               = (select fare_cents from public.estimate_fares_v2(-5.80, -35.21, -5.84, -35.20) where category = 'carro'), 'sem parada: preço igual ao de antes');
-- com uma parada fora do caminho fica mais caro
select tst.check((select fare_cents from public.estimate_fares_v3(-5.80, -35.21, -5.84, -35.20, '[{"lat":-5.78,"lng":-35.25,"address":"Parada"}]') where category = 'carro')
               > (select fare_cents from public.estimate_fares_v3(-5.80, -35.21, -5.84, -35.20, '[]') where category = 'carro'), 'com parada: preço maior');
select tst.fails($$select * from public.estimate_fares_v3(-5.8, -35.2, -5.84, -35.2, '[{"lat":1,"lng":1},{"lat":1,"lng":1},{"lat":1,"lng":1}]')$$, '2 paradas', 'no máximo 2 paradas');
select tst.fails($$select * from public.estimate_fares_v3(-5.8, -35.2, -5.84, -35.2, '[{"lat":200,"lng":1}]')$$, 'inválida', 'parada inválida recusada');

select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'pix', 'carro', '[{"lat":-5.82,"lng":-35.205,"address":"Farmácia"}]');
reset role;
select tst.check((select jsonb_array_length(stops) from public.rides where passenger_id = 'b0000000-0000-0000-0000-0000000000a1') = 1, 'corrida grava a parada');
select tst.check((select stops -> 0 ->> 'address' from public.rides where passenger_id = 'b0000000-0000-0000-0000-0000000000a1') = 'Farmácia', 'endereço da parada salvo');

set role authenticated;
select tst.as_user('b0000000-0000-0000-0000-0000000000d1');
select tst.check((select jsonb_array_length(stops) from public.list_open_rides_v4() limit 1) = 1, 'motorista vê a parada na oferta');
select tst.as_user('b0000000-0000-0000-0000-0000000000a1');
select tst.check(jsonb_array_length(public.get_active_ride() -> 'stops') = 1, 'corrida ativa traz as paradas');
reset role;
