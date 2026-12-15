-- Teste do Velo 11: categorias, carros próximos, ofertas, chat, compartilhar e calor.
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
 ('40000000-0000-0000-0000-0000000000a1', 'a@t.com', '{"full_name":"Ana Clara"}'),
 ('40000000-0000-0000-0000-0000000000a2', 'b@t.com', '{"full_name":"Bia"}'),
 ('40000000-0000-0000-0000-0000000000d1', 'd@t.com', '{"full_name":"Davi Souza","role":"driver"}'),
 ('40000000-0000-0000-0000-0000000000d2', 'e@t.com', '{"full_name":"Edu Premium","role":"driver"}'),
 ('40000000-0000-0000-0000-0000000000f1', 'x@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '40000000-0000-0000-0000-0000000000f1';
update public.drivers set status = 'approved';
insert into public.vehicles (driver_id, plate, model, color, year) values
 ('40000000-0000-0000-0000-0000000000d1', 'CAR0001', 'HB20', 'Branco', 2021),
 ('40000000-0000-0000-0000-0000000000d2', 'PRE0001', 'Corolla', 'Preto', 2024);

set role authenticated;

-- categorias
select tst.as_user('40000000-0000-0000-0000-0000000000f1');
select public.admin_set_driver_categories('40000000-0000-0000-0000-0000000000d2', '{carro,premium}');
select tst.fails($$select public.admin_set_driver_categories('40000000-0000-0000-0000-0000000000d1', '{jato}')$$, 'categoria inexistente recusada');
select tst.as_user('40000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.admin_update_category('moto', 0.7, 500, true)$$, 'motorista não liga categoria');

-- motoristas online perto da origem
select public.set_driver_online(true, -5.800, -35.210);
select tst.as_user('40000000-0000-0000-0000-0000000000d2');
select public.set_driver_online(true, -5.805, -35.212);

select tst.as_user('40000000-0000-0000-0000-0000000000a1');
create temp table t_est as select * from public.estimate_fares(-5.80, -35.21, -5.85, -35.21);
grant select on t_est to authenticated;
select tst.check((select count(*) = (select count(*) from public.ride_categories where active) from t_est), 'todas as categorias ativas com preço');
select tst.check((select fare_cents from t_est where category = 'premium') > (select fare_cents from t_est where category = 'carro')
             and (select fare_cents from t_est where category = 'moto') < (select fare_cents from t_est where category = 'carro'),
  'Premium mais caro, Moto mais barato');
select tst.check((select drivers_nearby = 2 and eta_minutes >= 1 from t_est where category = 'carro'), 'Carro: 2 motoristas por perto, com tempo de chegada');
select tst.check((select drivers_nearby = 1 from t_est where category = 'premium'), 'Premium: só o motorista Premium');
select tst.check((select active and eta_minutes is null and drivers_nearby = 0 from t_est where category = 'moto'), 'Moto ligada, sem motoboy por perto');
select tst.check((select count(*) = 2 from public.nearby_drivers(-5.80, -35.21)), 'passageira vê 2 carros livres por perto');
select tst.as_user('40000000-0000-0000-0000-0000000000f1');
select public.admin_update_category('moto', 0.7, 500, false);
select tst.as_user('40000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.request_ride_v2(-5.80,-35.21,'A',-5.85,-35.21,'B','pix','moto')$$, 'Moto desligada pelo painel não pode ser pedida');

-- pedido Premium: só o motorista Premium recebe e aceita
select public.request_ride_v2(-5.80,-35.21,'Rua A, 1, Natal',-5.85,-35.21,'Shopping, Natal','pix','premium');
select tst.check((select category = 'premium' and fare_cents = (select fare_cents from t_est where category = 'premium') from public.rides limit 1),
  'corrida Premium gravada com preço Premium');
select tst.as_user('40000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) = 0 from public.list_open_rides_v2()), 'motorista só-Carro não vê corrida Premium');
select tst.fails($$select public.accept_ride((select id from public.rides limit 1))$$, 'motorista só-Carro não aceita Premium');
select tst.check((select status = 'requested' from public.rides limit 1), 'corrida continua livre após recusa');
select tst.as_user('40000000-0000-0000-0000-0000000000d2');
select tst.check((select count(*) = 1 and bool_and(category_name = 'VELO Premium' and dest_address = 'Shopping, Natal' and commission_cents > 0)
                    from public.list_open_rides_v2()), 'motorista Premium vê categoria, destino e comissão');
select public.accept_ride((select id from public.rides limit 1));
select tst.check((select count(*) = 1 from public.nearby_drivers(-5.80, -35.21)), 'carro ocupado sai do mapa do passageiro');

-- chat
select public.send_ride_message((select id from public.rides limit 1), 'Estou chegando');
select tst.as_user('40000000-0000-0000-0000-0000000000a1');
select public.send_ride_message((select id from public.rides limit 1), '  Ok, estou no portão  ');
select tst.check((select count(*) = 2 and bool_or(body = 'Ok, estou no portão') from public.ride_messages), 'os dois lados conversam e leem');
select tst.as_user('40000000-0000-0000-0000-0000000000a2');
select tst.check((select count(*) = 0 from public.ride_messages), 'outra pessoa não lê o chat');
select tst.fails($$select public.send_ride_message((select id from public.rides limit 1), 'oi')$$, 'outra pessoa não escreve no chat');

-- compartilhar
select tst.as_user('40000000-0000-0000-0000-0000000000a1');
create temp table t_tok as select public.create_share_link((select id from public.rides limit 1)) as tok;
grant select on t_tok to authenticated, anon;
select tst.check(public.create_share_link((select id from public.rides limit 1)) = (select tok from t_tok), 'link é o mesmo se pedir de novo');
reset role; set role anon;
select tst.check((select (public.get_shared_ride(tok) #>> '{driver,first_name}') = 'Edu'
                         and (public.get_shared_ride(tok) #>> '{driver,vehicle,plate}') = 'PRE0001'
                         and public.get_shared_ride(tok)::text not like '%phone%' from t_tok),
  'link abre sem login: primeiro nome, carro e placa, sem telefone');
select tst.check(public.get_shared_ride('00000000-0000-0000-0000-000000000000') is null, 'link falso não mostra nada');
reset role; set role authenticated;
select tst.as_user('40000000-0000-0000-0000-0000000000a2');
select tst.fails($$select public.create_share_link((select id from public.rides limit 1))$$, 'só a passageira cria o link');

-- calor
select tst.as_user('40000000-0000-0000-0000-0000000000d1');
select tst.check((select sum(weight) >= 1 from public.demand_heat()), 'motorista vê o mapa de calor');
select tst.as_user('40000000-0000-0000-0000-0000000000a1');
select tst.fails($$select * from public.demand_heat()$$, 'passageira não vê o mapa de calor');

-- corrida termina: chat fecha, link mostra só o status
select tst.as_user('40000000-0000-0000-0000-0000000000d2');
select public.advance_ride((select id from public.rides limit 1));
select public.advance_ride((select id from public.rides limit 1));
select public.advance_ride((select id from public.rides limit 1));
select tst.check((select status = 'completed' from public.rides limit 1), 'corrida concluída');
select tst.fails($$select public.send_ride_message((select id from public.rides limit 1), 'tchau')$$, 'chat fecha ao terminar');
reset role; set role anon;
select tst.check((select public.get_shared_ride(tok) = '{"status": "completed"}'::jsonb from t_tok), 'link mostra só "concluída" depois');
