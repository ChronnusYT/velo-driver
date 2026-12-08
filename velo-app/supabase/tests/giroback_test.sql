-- Teste do taxímetro Giro-Back (Velo 07). Banco local com stubs de auth e net.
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
create or replace function tst.check(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok: %', p_msg;
end $$;
-- simula que o último ponto do GPS foi há N segundos (no teste tudo acontece no mesmo instante)
create or replace function tst.age_meter(p_secs int) returns void language sql security definer as
$$ update public.rides set meter_last_at = now() - make_interval(secs => p_secs) where status = 'in_progress' $$;
grant execute on all functions in schema tst to authenticated, anon;

insert into auth.users (id, email, raw_user_meta_data) values
 ('20000000-0000-0000-0000-0000000000a1', 'gp@t.com', '{"full_name":"Gabi Passageira"}'),
 ('20000000-0000-0000-0000-0000000000d1', 'gd@t.com', '{"full_name":"Hugo Motorista","role":"driver"}');
update public.drivers set status = 'approved' where id = '20000000-0000-0000-0000-0000000000d1';
insert into public.vehicles (driver_id, plate, model, color, year)
values ('20000000-0000-0000-0000-0000000000d1', 'GIR0B4K', 'Onix', 'Prata', 2022);
-- valores de teste: R$ 0,10/km e R$ 0,02/min
update public.fare_settings set giroback_per_km_cents = 10, giroback_per_min_cents = 2;

set role authenticated;
select tst.as_user('20000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.8000, -35.2100);

select tst.as_user('20000000-0000-0000-0000-0000000000a1');
select public.request_ride(-5.8000, -35.2100, 'Origem', -5.8300, -35.2100, 'Destino');

select tst.as_user('20000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.rides where driver_id is null and status = 'requested' and passenger_id = '20000000-0000-0000-0000-0000000000a1'));
select public.advance_ride((select id from public.rides where driver_id = auth.uid() and status = 'accepted'));

-- indo buscar o passageiro (arriving): NÃO conta
select public.update_driver_location(-5.7950, -35.2100);
select public.update_driver_location(-5.8000, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'arriving') = 0,
                 'caminho até o embarque não conta no Giro-Back');

-- passageiro embarcou
select public.advance_ride((select id from public.rides where driver_id = auth.uid() and status = 'arriving'));

-- 4 trechos de ~500 m, 1 minuto cada (~30 km/h)
select tst.age_meter(60); select public.update_driver_location(-5.8045, -35.2100);
select tst.age_meter(60); select public.update_driver_location(-5.8090, -35.2100);
select tst.age_meter(60); select public.update_driver_location(-5.8135, -35.2100);
select tst.age_meter(60); select public.update_driver_location(-5.8180, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'in_progress') between 1.95 and 2.05,
                 'taxímetro somou ~2 km em viagem');

-- tremida do GPS (5 m): não soma
select tst.age_meter(10); select public.update_driver_location(-5.81805, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'in_progress') between 1.95 and 2.05,
                 'tremida do GPS parado não soma');

-- salto de GPS (5 km em 10 s): não soma
select tst.age_meter(10); select public.update_driver_location(-5.8630, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'in_progress') between 1.95 and 2.05,
                 'salto impossível do GPS não soma');

-- volta para a rota (salto reposicionou o ponto; este trecho de 5 km em 10 s também é ignorado)
select tst.age_meter(10); select public.update_driver_location(-5.8180, -35.2100);
-- mais ~1 km real
select tst.age_meter(120); select public.update_driver_location(-5.8270, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'in_progress') between 2.95 and 3.05,
                 'continua contando depois do salto (~3 km)');

-- finalizar
select public.advance_ride((select id from public.rides where driver_id = auth.uid() and status = 'in_progress'));
reset role;
select tst.check((select giroback_cents from public.rides where driver_id = '20000000-0000-0000-0000-0000000000d1' and status = 'completed')
                 = round((select meter_km from public.rides where driver_id = '20000000-0000-0000-0000-0000000000d1' and status = 'completed') * 10)::int
                   + (select trip_minutes from public.rides where driver_id = '20000000-0000-0000-0000-0000000000d1' and status = 'completed') * 2,
                 'Giro-Back = km x R$/km + minutos x R$/min');
select tst.check((select fare_cents from public.rides where driver_id = '20000000-0000-0000-0000-0000000000d1' and status = 'completed')
                 = (select fare_cents from public.estimate_fare(-5.8000, -35.2100, -5.8300, -35.2100)),
                 'preço do passageiro não muda com o Giro-Back');

-- depois de finalizado, andar não soma mais
set role authenticated;
select tst.as_user('20000000-0000-0000-0000-0000000000d1');
select public.update_driver_location(-5.9000, -35.2100);
select tst.check((select meter_km from public.rides where driver_id = auth.uid() and status = 'completed') between 2.95 and 3.05,
                 'fora de viagem não conta');
select tst.check((select total_cents from public.my_giroback()) > 0, 'motorista vê o total do Giro-Back');

-- passageiro não consegue mexer no taxímetro
select tst.as_user('20000000-0000-0000-0000-0000000000a1');
do $$ begin
  perform public.meter_tick('20000000-0000-0000-0000-0000000000d1', 0, 0);
  raise exception 'FALHOU: passageiro chamou meter_tick';
exception when insufficient_privilege then raise notice 'ok (bloqueado): meter_tick direto';
end $$;
reset role;

select 'TODOS OS TESTES DO GIRO-BACK PASSARAM' as resultado;
