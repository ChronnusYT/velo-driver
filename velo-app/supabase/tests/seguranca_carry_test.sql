-- Teste de Velo 08 (pânico, níveis, termos, configurações) e Velo 09 (Velo Carry e acerto semanal).
-- Banco local com stubs de auth e net.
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
-- executa um comando e confirma que ele dá erro
create or replace function tst.fails(p_sql text, p_msg text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok: % (erro esperado: %)', p_msg, sqlerrm;
    return;
  end;
  raise exception 'FALHOU: % (deveria dar erro)', p_msg;
end $$;
grant execute on all functions in schema tst to authenticated, anon;

-- A = passageira, D = motorista aprovado, E = motorista pendente, X = admin
insert into auth.users (id, email, raw_user_meta_data) values
 ('30000000-0000-0000-0000-0000000000a1', 'a@t.com', '{"full_name":"Ana","terms_version":"2026-12"}'),
 ('30000000-0000-0000-0000-0000000000a2', 'b@t.com', '{"full_name":"Bia"}'),
 ('30000000-0000-0000-0000-0000000000d1', 'd@t.com', '{"full_name":"Davi","role":"driver","terms_version":"2026-12"}'),
 ('30000000-0000-0000-0000-0000000000e1', 'e@t.com', '{"full_name":"Edu","role":"driver"}'),
 ('30000000-0000-0000-0000-0000000000f1', 'x@t.com', '{"full_name":"Admin","role":"admin"}');
update public.profiles set role = 'admin' where id = '30000000-0000-0000-0000-0000000000f1';
update public.drivers set status = 'approved' where id = '30000000-0000-0000-0000-0000000000d1';
insert into public.vehicles (driver_id, plate, model, color, year)
values ('30000000-0000-0000-0000-0000000000d1', 'CAR0001', 'HB20', 'Branco', 2021);

-- semana atual e três semanas passadas (segunda-feira)
create table tst.w as select public.week_start_of(now()) - 21 as w0;
grant select on tst.w to authenticated;

set role authenticated;

-- ------------------------------------------------------------- termos
select tst.as_user('30000000-0000-0000-0000-0000000000a1');
select tst.check((select terms_accepted_at is not null and terms_version = '2026-12' from public.profiles where id = auth.uid()),
  'aceite dos termos gravado no cadastro');
select tst.as_user('30000000-0000-0000-0000-0000000000a2');
select tst.check((select terms_accepted_at is null from public.profiles where id = auth.uid()), 'sem aceite fica vazio');
select public.accept_terms('2026-12');
select tst.check((select terms_accepted_at is not null from public.profiles where id = auth.uid()), 'aceite pelo app depois do cadastro');

-- ------------------------------------------------------------- pânico
select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.80, -35.21);
select tst.as_user('30000000-0000-0000-0000-0000000000a1');
select public.request_ride(-5.80, -35.21, 'Origem', -5.83, -35.21, 'Destino');
select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.rides where status = 'requested' limit 1));

select tst.as_user('30000000-0000-0000-0000-0000000000a1');
create temp table t_alert as
  select public.trigger_panic((select id from public.rides where status = 'accepted' limit 1), -5.81, -35.21) as id;
select tst.check((select role = 'passenger' and ride_id is not null and status = 'open'
                    from public.panic_alerts where id = (select id from t_alert)), 'passageira aciona o pânico ligado à corrida');
select tst.check(public.trigger_panic(null, -5.82, -35.21) = (select id from t_alert), 'toque repetido reaproveita o mesmo alerta');
select tst.check((select lat = -5.82 from public.panic_alerts where id = (select id from t_alert)), 'posição do alerta atualizada');

select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select public.trigger_panic((select id from public.rides where status = 'accepted' limit 1), -5.81, -35.21);
select tst.check((select count(*) = 1 and bool_and(role = 'driver') from public.panic_alerts), 'motorista vê só o próprio alerta');

select tst.as_user('30000000-0000-0000-0000-0000000000a2');
select public.trigger_panic((select id from public.rides limit 1), 0, 0);
select tst.check((select ride_id is null from public.panic_alerts where user_id = auth.uid()), 'alerta sem corrida de outra pessoa');
select tst.fails($$select public.admin_resolve_panic((select id from public.panic_alerts limit 1))$$, 'não-admin não resolve alerta');

select tst.as_user('30000000-0000-0000-0000-0000000000f1');
select tst.check((select count(*) = 3 from public.panic_alerts), 'admin vê todos os alertas');
select public.admin_resolve_panic((select id from t_alert), 'Liguei para a passageira, tudo bem');
select tst.check((select status = 'resolved' and resolved_by = auth.uid() from public.panic_alerts where id = (select id from t_alert)),
  'admin resolve o alerta');

-- encerra a corrida de teste
select tst.as_user('30000000-0000-0000-0000-0000000000a1');
select public.cancel_ride((select id from public.rides where status = 'accepted' limit 1), 'teste');

-- ------------------------------------------------------- configurações
select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.admin_update_settings('{"commission_pct": 1}')$$, 'motorista não altera tarifa');
select tst.as_user('30000000-0000-0000-0000-0000000000f1');
select public.admin_update_settings('{"commission_pct": 12, "giroback_per_km_cents": 15}');
select tst.check((select commission_pct = 12 and giroback_per_km_cents = 15 and per_km_cents = 160 from public.fare_settings),
  'admin altera só os campos enviados');
select tst.fails($$select public.admin_update_settings('{"per_km_cents": -1}')$$, 'valor negativo recusado');
select tst.fails($$select public.admin_update_settings('{"carry_cap_pct": 80}')$$, 'teto do Carry acima de 50% recusado');
select tst.check((select per_km_cents = 160 from public.fare_settings), 'valor recusado não fica gravado');
select public.admin_update_settings('{"commission_pct": 10, "giroback_per_km_cents": 10}');

-- ------------------------------------------------------- Velo Carry
create temp table t_ids (k text primary key, id uuid);
grant all on t_ids to authenticated;
insert into t_ids values ('oficina', public.admin_save_partner('{"name":"Oficina Boa","category":"oficina","commission_pct":10}'));
insert into t_ids values ('lava', public.admin_save_partner('{"name":"Lava Rápido","category":"lava_jato"}'));
insert into t_ids values ('revisao', public.admin_save_plan(jsonb_build_object(
  'partner_id', (select id from t_ids where k = 'oficina'), 'title', 'Revisão completa',
  'price_cents', 60000, 'billing', 'one_time', 'installments', 2)));
insert into t_ids values ('mensal', public.admin_save_plan(jsonb_build_object(
  'partner_id', (select id from t_ids where k = 'lava'), 'title', 'Lavagem ilimitada',
  'price_cents', 10000, 'billing', 'monthly', 'grace_days', 30)));
select tst.check((select count(*) = 2 from public.carry_plans), 'admin cadastra parceiros e planos');

select tst.as_user('30000000-0000-0000-0000-0000000000e1');
select tst.fails($$select public.subscribe_carry_plan((select id from t_ids where k = 'revisao'))$$, 'motorista pendente não adere');
select tst.check((select count(*) = 0 from public.carry_plans), 'motorista pendente não vê os planos');

select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select public.subscribe_carry_plan((select id from t_ids where k = 'revisao'));
select public.subscribe_carry_plan((select id from t_ids where k = 'mensal'));
select tst.check((select count(*) = 4 and sum(amount_cents) = 70000 from public.carry_installments),
  'adesões geram 2 parcelas da revisão + 2 metades da mensalidade');
select tst.fails($$select public.subscribe_carry_plan((select id from t_ids where k = 'revisao'))$$, 'não adere duas vezes ao mesmo plano');
select tst.fails($$select public.cancel_carry_subscription((select id from public.carry_subscriptions where billing = 'one_time'))$$,
  'serviço parcelado não se cancela pelo app');

select tst.as_user('30000000-0000-0000-0000-0000000000a1');
select tst.check((select count(*) = 0 from public.carry_installments), 'passageira não vê parcelas do motorista');

-- volta tudo 3 semanas no tempo e cria corridas finalizadas (como superusuário)
reset role;
update public.carry_installments set due_week = due_week - 21;
update public.carry_subscriptions set next_cycle_on = public.week_start_of(((select w0 from tst.w) + interval '1 month')::timestamp at time zone 'America/Fortaleza')
 where billing = 'monthly';
-- semana 0: 10 corridas de R$ 200, Giro-Back R$ 5 no total → líquido R$ 1.850, teto 15% = R$ 277,50
insert into public.rides (passenger_id, driver_id, status, origin_lat, origin_lng, dest_lat, dest_lng,
                          distance_km, est_minutes, fare_cents, commission_cents, giroback_cents, completed_at, meter_km)
select '30000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000d1', 'completed', -5.8, -35.2, -5.83, -35.2,
       5, 12, 20000, 2000, 500, ((select w0 from tst.w)::timestamp + interval '2 days 12 hours') at time zone 'America/Fortaleza', 5
from generate_series(1, 10);
-- semana 2: 10 corridas de R$ 300 → líquido R$ 2.750, teto R$ 412,50
insert into public.rides (passenger_id, driver_id, status, origin_lat, origin_lng, dest_lat, dest_lng,
                          distance_km, est_minutes, fare_cents, commission_cents, giroback_cents, completed_at, meter_km)
select '30000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000d1', 'completed', -5.8, -35.2, -5.83, -35.2,
       5, 12, 30000, 3000, 500, ((select w0 from tst.w) + 14 + interval '3 days 10 hours') at time zone 'America/Fortaleza', 5
from generate_series(1, 10);
set role authenticated;

select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.close_week((select w0 from tst.w))$$, 'motorista não fecha semana');

select tst.as_user('30000000-0000-0000-0000-0000000000f1');
select tst.fails($$select public.close_week(public.week_start_of(now()))$$, 'semana em andamento não fecha');
select tst.fails($$select public.close_week((select w0 from tst.w) + 1)$$, 'semana precisa começar na segunda');

-- semana 0: cabe R$ 277,50; primeira parcela da revisão (R$ 300) é paga em parte
select tst.check(public.close_week((select w0 from tst.w)) = 1, 'semana 0 fechada para 1 motorista');
select tst.check((select rides_count = 10 and gross_cents = 200000 and commission_cents = 20000 and giroback_cents = 5000
                         and net_earnings_cents = 185000 and carry_cap_cents = 27750 and carry_cents = 27750
                         and balance_cents = 5000 - 20000 - 27750
                    from public.weekly_statements where week_start = (select w0 from tst.w)),
  'acerto da semana 0: teto de 15% respeitado e saldo = Giro-Back − comissão − Carry');
select tst.check((select amount_cents = 2250 and deferrals = 1 from public.carry_installments
                   where status = 'pending' and due_week = (select w0 from tst.w)
                     and subscription_id = (select id from public.carry_subscriptions where billing = 'one_time')),
  'sobra da parcela (R$ 22,50) fica para a próxima semana');
select tst.check(public.close_week((select w0 from tst.w)) = 0, 'fechar de novo não duplica');

-- semana 1: sem corridas (abaixo do mínimo) → nada descontado, 2º adiamento suspende os planos
select tst.check(public.close_week((select w0 from tst.w) + 7) = 1, 'semana 1 fechada');
select tst.check((select carry_cents = 0 and carry_cap_cents = 0 and balance_cents = 0
                    from public.weekly_statements where week_start = (select w0 from tst.w) + 7),
  'abaixo do ganho mínimo não desconta');
select tst.check((select count(*) = 2 from public.carry_subscriptions where status = 'suspended'),
  'parcela adiada 2 vezes suspende o plano');

-- semana 2: teto R$ 412,50 cobre a revisão inteira; mensalidade fica com R$ 10 pendente
select tst.check(public.close_week((select w0 from tst.w) + 14) = 1, 'semana 2 fechada');
select tst.check((select carry_cents = 41250 from public.weekly_statements where week_start = (select w0 from tst.w) + 14),
  'semana 2 desconta exatamente o teto');
select tst.check((select status = 'finished' and benefits_from = (select w0 from tst.w) + 6
                    from public.carry_subscriptions where billing = 'one_time'),
  'revisão quitada: plano concluído, benefício desde o 1º pagamento');
select tst.check((select status = 'suspended' and benefits_from = (select w0 from tst.w) + 14 + 6 + 30
                    from public.carry_subscriptions where billing = 'monthly'),
  'mensalidade ainda devendo continua suspensa; carência de 30 dias após o 1º pagamento');
select tst.check((select sum(amount_cents) = 1000 from public.carry_installments where status = 'pending'),
  'sobra de R$ 10 da mensalidade pendente');
select tst.check((select sum(amount_cents) = 27750 + 41250 from public.carry_installments where status = 'paid'),
  'total pago bate com os acertos');

select public.admin_settle_statement((select id from public.weekly_statements where week_start = (select w0 from tst.w)));
select tst.check((select status = 'settled' and settled_by = auth.uid() from public.weekly_statements
                   where week_start = (select w0 from tst.w)), 'admin marca acerto como pago');

select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) = 3 from public.weekly_statements), 'motorista vê os próprios acertos');
select tst.check((public.my_week_preview() ->> 'carry_due_cents')::int = 1000, 'prévia da semana mostra parcela pendente');
select tst.check((public.my_week_preview() ->> 'week_start')::date = public.week_start_of(now()), 'prévia é da semana atual');
select public.cancel_carry_subscription((select id from public.carry_subscriptions where billing = 'monthly'));
select tst.check((select status = 'cancelled' and next_cycle_on is null from public.carry_subscriptions where billing = 'monthly'),
  'motorista cancela a mensalidade (próximos meses)');

select tst.as_user('30000000-0000-0000-0000-0000000000a1');
select tst.check((select count(*) = 0 from public.weekly_statements), 'passageira não vê acertos');

-- ------------------------------------------------------------- níveis
select tst.as_user('30000000-0000-0000-0000-0000000000d1');
select tst.check(public.driver_level() ->> 'level' = 'bronze' and (public.driver_level() ->> 'rides')::int = 20
                 and public.driver_level() ->> 'next' = 'prata', 'motorista novo é Bronze');
select tst.as_user('30000000-0000-0000-0000-0000000000e1');
select tst.fails($$select public.driver_level('30000000-0000-0000-0000-0000000000d1')$$, 'outro motorista não vê o nível');

reset role;
update public.drivers set rating_avg = 4.7, created_at = now() - interval '3 months'
 where id = '30000000-0000-0000-0000-0000000000d1';
insert into public.rides (passenger_id, driver_id, status, origin_lat, origin_lng, dest_lat, dest_lng,
                          distance_km, est_minutes, fare_cents, commission_cents, completed_at, meter_km)
select '30000000-0000-0000-0000-0000000000a1', '30000000-0000-0000-0000-0000000000d1', 'completed', -5.8, -35.2, -5.83, -35.2,
       5, 12, 1500, 150, now() - interval '60 days', 4
from generate_series(1, 80);
set role authenticated;

select tst.as_user('30000000-0000-0000-0000-0000000000f1');
select tst.check((select level = 'prata' and rides = 100 from public.admin_driver_levels()
                   where driver_id = '30000000-0000-0000-0000-0000000000d1'),
  '100 corridas, nota 4,7 e 3 meses = Prata');
