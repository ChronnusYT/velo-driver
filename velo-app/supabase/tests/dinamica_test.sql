-- Teste do Velo 14: dinâmica automática.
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

insert into auth.users (id, email, raw_user_meta_data)
select ('70000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid, 'p' || g || '@t.com', '{"full_name":"Pax"}'::jsonb
  from generate_series(1, 6) g;
insert into auth.users (id, email, raw_user_meta_data) values
 ('70000000-0000-0000-0000-0000000000d1', 'd@t.com', '{"full_name":"Davi","role":"driver"}'),
 ('70000000-0000-0000-0000-0000000000f1', 'x@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '70000000-0000-0000-0000-0000000000f1';
update public.drivers set status = 'approved';
insert into public.vehicles (driver_id, plate, model, color, year) values ('70000000-0000-0000-0000-0000000000d1', 'CAR0001', 'HB20', 'Branco', 2021);

set role authenticated;
-- sem procura: sem dinâmica
select tst.as_user('70000000-0000-0000-0000-000000000001');
select tst.check((select coalesce(max(surge_cents), 0) = 0 from public.estimate_fares_v2(-5.80, -35.21, -5.85, -35.21)), 'pouca procura: sem adicional');

-- 6 pessoas olhando preço no mesmo bairro e nenhum motorista livre
do $$ begin
  for g in 2..6 loop
    perform tst.as_user(('70000000-0000-0000-0000-0000000000' || lpad(g::text, 2, '0'))::uuid);
    perform count(*) from public.estimate_fares_v2(-5.801, -35.211, -5.85, -35.21);
  end loop;
end $$;
select tst.as_user('70000000-0000-0000-0000-0000000000f1');
select public.admin_save_surge('{"enabled": true}'::jsonb);  -- força recalcular agora
select tst.as_user('70000000-0000-0000-0000-000000000001');
create temp table e as select * from public.estimate_fares_v2(-5.80, -35.21, -5.85, -35.21); grant select on e to authenticated;
select tst.check((select surge_cents from e where category = 'carro') = 500, 'muita procura e nenhum motorista: +R$ 5,00');
select tst.check((select surge_cents from e where category = 'moto') = 250, 'Moto: metade do adicional');

-- o pedido sai com a dinâmica; comissão sem o adicional
select public.request_ride_v2(-5.80, -35.21, 'A', -5.85, -35.21, 'B', 'pix', 'carro');
select tst.check((select surge_cents = 500 and fare_cents = (select fare_cents from e where category = 'carro')
                    from public.rides order by created_at desc limit 1), 'corrida sai com o adicional no preço');
reset role;
select tst.check((select r.commission_cents = round((r.fare_cents - r.surge_cents) * f.commission_pct / 100)
                    from public.rides r, public.fare_settings f order by r.created_at desc limit 1), 'comissão não incide sobre o adicional');
set role authenticated;
select tst.as_user('70000000-0000-0000-0000-000000000001');

-- motorista vê zona e oferta com o adicional
select tst.as_user('70000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.80, -35.21);
select tst.check((select count(*) >= 1 and max(amount_cents) = 500 and max(people) >= 6 from public.surge_map()), 'motorista vê a zona com +R$ 5 e pessoas');
select tst.check((select surge_cents = 500 from public.list_open_rides_v3() limit 1), 'oferta mostra o adicional');

-- passageiro não vê o mapa; não altera configuração
select tst.as_user('70000000-0000-0000-0000-000000000001');
select tst.fails($$select * from public.surge_map()$$, 'passageiro não vê o mapa da dinâmica');
select tst.fails($$select public.admin_save_surge('{"enabled": false}')$$, 'passageiro não mexe na dinâmica');

-- zona manual (evento) e desligar
select tst.as_user('70000000-0000-0000-0000-0000000000f1');
select public.admin_save_surge_zone(jsonb_build_object('label', 'Show no Nogueirão', 'lat', -5.19, 'lng', -37.34,
  'radius_km', 1.5, 'amount_cents', 300, 'ends_at', now() + interval '3 hours'));
select tst.check((select count(*) = 1 from public.surge_map() where manual and label = 'Show no Nogueirão'), 'zona manual de evento aparece');
select tst.fails($$select public.admin_save_surge('{"steps": [[0.5, 100]]}')$$, 'faixa inválida recusada');
select public.admin_save_surge('{"enabled": false}'::jsonb);
select tst.as_user('70000000-0000-0000-0000-000000000003');
select tst.check((select coalesce(max(surge_cents), 0) = 0 from public.estimate_fares_v2(-5.80, -35.21, -5.85, -35.21)), 'dinâmica desligada no painel: sem adicional');
