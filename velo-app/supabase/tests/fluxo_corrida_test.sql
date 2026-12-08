-- Teste de ponta a ponta do fluxo de corrida + regras de segurança.
-- Roda num Postgres com o stub de auth (ver supabase/tests/README.md).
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

-- executa SQL e exige que dê erro contendo o trecho esperado
create or replace function tst.expect_error(p_sql text, p_fragment text) returns void
language plpgsql as $$
begin
  begin
    execute p_sql;
  exception when others then
    if position(lower(p_fragment) in lower(sqlerrm)) = 0 then
      raise exception 'FALHOU: erro inesperado em [%]: %', p_sql, sqlerrm;
    end if;
    raise notice 'ok (bloqueado): %', left(p_sql, 70);
    return;
  end;
  raise exception 'FALHOU: deveria ter dado erro: %', p_sql;
end $$;

create or replace function tst.check(p_cond boolean, p_msg text) returns void
language plpgsql as $$
begin
  if not coalesce(p_cond, false) then raise exception 'FALHOU: %', p_msg; end if;
  raise notice 'ok: %', p_msg;
end $$;

grant execute on all functions in schema tst to authenticated, anon;

-- ---------------- usuários ----------------
insert into auth.users (id, email, raw_user_meta_data) values
 ('00000000-0000-0000-0000-0000000000a1', 'p1@t.com', '{"full_name":"Ana Passageira","role":"passenger"}'),
 ('00000000-0000-0000-0000-0000000000a2', 'p2@t.com', '{"full_name":"Beto Passageiro"}'),
 ('00000000-0000-0000-0000-0000000000d1', 'd1@t.com', '{"full_name":"Carlos Motorista","role":"driver","phone":"84999990000"}'),
 ('00000000-0000-0000-0000-0000000000d2', 'd2@t.com', '{"full_name":"Duda Motorista","role":"driver"}'),
 ('00000000-0000-0000-0000-0000000000ad', 'ad@t.com', '{"full_name":"Hacker","role":"admin"}');

select tst.check((select role from public.profiles where id = '00000000-0000-0000-0000-0000000000ad') = 'passenger',
                 'cadastro pedindo role=admin vira passageiro');
select tst.check((select count(*) from public.drivers) = 2, 'motoristas criados automaticamente como pendentes');

-- promove admin de verdade (só o dono do banco consegue)
update public.profiles set role = 'admin' where id = '00000000-0000-0000-0000-0000000000ad';

-- motoristas de teste: dispensados da regra de documentos (Velo 16)
do $$ begin update public.drivers set docs_required = false; exception when undefined_column then null; end $$;
set role authenticated;

-- ---------------- motorista pendente ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select public.submit_driver_profile('12345678900', true, 'qwe1a23', 'Onix', 'Prata', 2021);
select tst.expect_error($$select public.set_driver_online(true, -5.79, -35.21)$$, 'não foi aprovado');
select tst.expect_error($$select public.admin_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'approved')$$, 'administradores');

-- ---------------- admin aprova ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000ad');
select public.admin_set_driver_status('00000000-0000-0000-0000-0000000000d1', 'approved');
select public.admin_set_driver_status('00000000-0000-0000-0000-0000000000d2', 'approved');

-- D2 aprovado mas sem veículo
select tst.as_user('00000000-0000-0000-0000-0000000000d2');
select tst.expect_error($$select public.set_driver_online(true, -5.80, -35.20)$$, 'veículo');
select public.submit_driver_profile('99988877766', true, 'abc1d23', 'HB20', 'Branco', 2020);
-- D2 online, mas longe (Mossoró)
select public.set_driver_online(true, -5.19, -37.34);

-- D1 online perto (Natal)
select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.7950, -35.2110);

-- ---------------- passageiro pede corrida ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000a1');
select tst.check((select fare_cents from public.estimate_fare(-5.7945, -35.2110, -5.8400, -35.2000)) >= 700,
                 'estimativa de tarifa respeita mínimo');
select public.request_ride(-5.7945, -35.2110, 'Ponta Negra', -5.8400, -35.2000, 'Shopping', 'pix');
select tst.expect_error($$select public.request_ride(-5.79, -35.21, 'a', -5.84, -35.20, 'b')$$, 'em andamento');
select tst.expect_error($$select public.request_ride(-5.79, -35.21, 'a', -5.7901, -35.2101, 'b')$$, 'em andamento');

-- tentativas de burlar
select tst.expect_error($$insert into public.rides (passenger_id, origin_lat, origin_lng, dest_lat, dest_lng, distance_km, est_minutes, fare_cents, commission_cents) values (auth.uid(), 0,0,0,0,1,1,1,0)$$, 'permission denied');
select tst.expect_error($$update public.rides set fare_cents = 1$$, 'permission denied');
select tst.expect_error($$update public.profiles set role = 'admin' where id = auth.uid()$$, 'permission denied');
select tst.expect_error($$update public.drivers set status = 'approved'$$, 'permission denied');
update public.profiles set full_name = 'Ana P.' where id = auth.uid();
select tst.check((select full_name from public.profiles where id = auth.uid()) = 'Ana P.', 'passageiro edita o próprio nome');
select tst.check((select count(*) from public.drivers) = 0, 'passageiro não vê motoristas antes do aceite');

-- outro passageiro não vê a corrida
select tst.as_user('00000000-0000-0000-0000-0000000000a2');
select tst.check((select count(*) from public.rides) = 0, 'outro passageiro não vê corrida alheia');
select tst.check((select count(*) from public.profiles) = 1, 'passageiro só vê o próprio perfil');

-- ---------------- motoristas ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000d2');
select tst.check((select count(*) from public.list_open_rides()) = 0, 'motorista longe não recebe a corrida');

select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) from public.list_open_rides()) = 1, 'motorista perto recebe a corrida');
select public.accept_ride((select id from public.rides where status = 'requested'));

select tst.as_user('00000000-0000-0000-0000-0000000000d2');
select tst.expect_error($$select public.accept_ride((select id from public.rides limit 1))$$, 'não está mais disponível');
select tst.expect_error($$select public.advance_ride((select id from public.rides limit 1))$$, 'sem permissão');

-- ---------------- passageiro acompanha ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000a1');
select tst.check((public.get_active_ride() -> 'driver' ->> 'name') = 'Carlos Motorista', 'passageiro vê nome do motorista');
select tst.check((public.get_active_ride() -> 'driver' -> 'vehicle' ->> 'plate') = 'QWE1A23', 'passageiro vê placa');
select tst.check((select count(*) from public.drivers) = 1, 'passageiro vê posição do seu motorista');
select tst.check((select count(*) from public.profiles) = 2, 'passageiro vê perfil do seu motorista');

select tst.as_user('00000000-0000-0000-0000-0000000000a2');
select tst.check((select count(*) from public.drivers) = 0, 'outro passageiro não vê o motorista');

-- ---------------- corrida até o fim ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select tst.check((public.advance_ride((select id from public.rides where driver_id = auth.uid()))).status = 'arriving', 'motorista a caminho');
select tst.check((public.advance_ride((select id from public.rides where driver_id = auth.uid()))).status = 'in_progress', 'corrida iniciada');

select tst.as_user('00000000-0000-0000-0000-0000000000a1');
select tst.expect_error($$select public.cancel_ride((select id from public.rides limit 1))$$, 'não pode mais ser cancelada');

select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select tst.check((public.advance_ride((select id from public.rides where driver_id = auth.uid()))).status = 'completed', 'corrida concluída');

select tst.as_user('00000000-0000-0000-0000-0000000000a1');
select public.rate_ride((select id from public.rides limit 1), 4, 'Ótimo');
select tst.expect_error($$select public.rate_ride((select id from public.rides limit 1), 5)$$, 'duplicate');
select tst.check(public.get_active_ride() is null, 'sem corrida ativa depois de concluir');

-- motorista avalia o passageiro (Velo 16: média guardada no perfil)
select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select public.rate_ride((select id from public.rides limit 1), 3);
select tst.expect_error($$select public.rate_ride((select id from public.rides limit 1), 6)$$, '1 a 5');

-- ---------------- motorista desiste: corrida volta para a fila ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000a2');
select public.request_ride(-5.80, -35.21, 'Lagoa Nova', -5.83, -35.22, 'UFRN');
select tst.as_user('00000000-0000-0000-0000-0000000000d1');
select public.accept_ride((select id from public.rides where status = 'requested'));
select tst.check((public.cancel_ride((select id from public.rides where driver_id = auth.uid() and status = 'accepted'))).status = 'requested',
                 'motorista desiste e corrida volta para a fila');

select tst.as_user('00000000-0000-0000-0000-0000000000a2');
select tst.check((public.cancel_ride((select id from public.rides where status = 'requested'))).status = 'cancelled', 'passageiro cancela');

-- ---------------- admin vê tudo ----------------
select tst.as_user('00000000-0000-0000-0000-0000000000ad');
select tst.check((select count(*) from public.rides) = 2, 'admin vê todas as corridas');

reset role;
-- ---------------- anônimo ----------------
set role anon;
select tst.as_user(null);
select tst.expect_error($$select public.request_ride(-5.79, -35.21, 'a', -5.84, -35.20, 'b')$$, 'permission denied');
select tst.expect_error($$select * from public.rides$$, 'permission denied');
reset role;

-- conferência da nota do motorista
select tst.check((select rating_avg from public.drivers where id = '00000000-0000-0000-0000-0000000000d1') = 4.00,
                 'nota do motorista recalculada (primeira nota 4 = 4,00)');

do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'profiles' and column_name = 'rating_count') then
    perform tst.check((select rating_avg = 3 and rating_count = 1 from public.profiles where id = '00000000-0000-0000-0000-0000000000a1'), 'nota do passageiro recalculada (3 estrelas)');
  end if;
end $$;

select tst.check(not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and tablename = 'drivers'), 'posição dos motoristas fora do tempo real geral');

-- Velo 17: corrida marcada como teste sai da prévia da semana
do $$ begin
  if exists (select 1 from information_schema.columns where table_name = 'rides' and column_name = 'is_test') then
    perform set_config('request.jwt.claim.sub', '00000000-0000-0000-0000-0000000000d1', false);
    perform tst.check((public.my_week_preview() ->> 'rides')::int >= 1, 'prévia conta a corrida normal');
    update public.rides set is_test = true where driver_id = '00000000-0000-0000-0000-0000000000d1';
    perform tst.check((public.my_week_preview() ->> 'rides')::int = 0, 'corrida de teste sai da prévia da semana');
    update public.rides set is_test = false;
  end if;
end $$;

select 'TODOS OS TESTES PASSARAM' as resultado;
