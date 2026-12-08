-- Teste do Velo 16: motorista novo só é aprovado com CNH, CRLV e foto de perfil.
\set ON_ERROR_STOP 1

-- testes antigos: selfie do dia desligada (Velo 20 tem teste próprio)
do $$ begin
  if exists (select 1 from pg_attribute where attrelid = 'public.fare_settings'::regclass and attname = 'daily_selfie_mode') then
    update public.fare_settings set daily_selfie_mode = 'off';
  end if;
end $$;

create schema if not exists realtime;
create table if not exists realtime.sent_log (payload jsonb, event text, topic text, private boolean);
create or replace function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
language sql as $$ insert into realtime.sent_log values (payload, event, topic, private) $$;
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

insert into auth.users (id, email, raw_user_meta_data) values
 ('60000000-0000-0000-0000-0000000000d1', 'n1@t.com', '{"full_name":"Novo Motorista","role":"driver"}'),
 ('60000000-0000-0000-0000-0000000000ad', 'ad@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '60000000-0000-0000-0000-0000000000ad';

select tst.check((select docs_required from public.drivers where id = '60000000-0000-0000-0000-0000000000d1'), 'motorista novo exige documentos');

set role authenticated;
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select public.submit_driver_profile('12345678900', true, 'abc1d23', 'Onix', 'Prata', 2021);
select tst.fails($$select public.set_driver_online(true, -5.79, -35.21)$$, 'não foi aprovado', 'motorista em análise não fica online');

select tst.as_user('60000000-0000-0000-0000-0000000000ad');
select tst.fails($$select public.admin_set_driver_status('60000000-0000-0000-0000-0000000000d1', 'approved')$$, 'CNH, CRLV, foto de perfil', 'sem documentos não aprova');

select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select public.submit_document('cnh', '60000000-0000-0000-0000-0000000000d1/cnh.jpg', current_date + 300);
select public.submit_document('crlv', '60000000-0000-0000-0000-0000000000d1/crlv.jpg', current_date + 200);

select tst.as_user('60000000-0000-0000-0000-0000000000ad');
select tst.fails($$select public.admin_set_driver_status('60000000-0000-0000-0000-0000000000d1', 'approved')$$, 'foto de perfil', 'falta só a foto: avisa qual');
select tst.check((select count(*) from public.admin_driver_documents('60000000-0000-0000-0000-0000000000d1')) = 2, 'painel vê os documentos enviados');

select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.fails($$select * from public.admin_driver_documents('60000000-0000-0000-0000-0000000000d1')$$, 'administradores', 'motorista não usa a função do painel');
select public.submit_document('selfie', '60000000-0000-0000-0000-0000000000d1/selfie.jpg');

select tst.as_user('60000000-0000-0000-0000-0000000000ad');
select public.admin_set_driver_status('60000000-0000-0000-0000-0000000000d1', 'approved');
reset role;
select tst.check((select status from public.drivers where id = '60000000-0000-0000-0000-0000000000d1') = 'approved', 'com os 3 documentos, aprova');
select tst.check((select count(*) from public.driver_documents where driver_id = '60000000-0000-0000-0000-0000000000d1' and status = 'approved') = 3, 'documentos aprovados junto com o motorista');

-- documento recusado conta como faltando
update public.drivers set status = 'pending' where id = '60000000-0000-0000-0000-0000000000d1';
update public.driver_documents set status = 'rejected', note = 'ilegível' where doc_type = 'crlv';
set role authenticated;
select tst.as_user('60000000-0000-0000-0000-0000000000ad');
select tst.fails($$select public.admin_set_driver_status('60000000-0000-0000-0000-0000000000d1', 'approved')$$, 'CRLV', 'documento recusado bloqueia a aprovação');
-- bloquear continua liberado sem documentos
select public.admin_set_driver_status('60000000-0000-0000-0000-0000000000d1', 'blocked');
reset role;
select tst.check((select status from public.drivers where id = '60000000-0000-0000-0000-0000000000d1') = 'blocked', 'bloquear não depende de documentos');

-- nota do passageiro
select tst.check((select rating_avg = 5 and rating_count = 0 from public.profiles where id = '60000000-0000-0000-0000-0000000000d1'), 'passageiro começa com nota 5 e nenhuma avaliação');

-- privacidade: CNH não sai pela tabela; admin lê pela função
set role authenticated;
select tst.as_user('60000000-0000-0000-0000-0000000000d1');
select tst.fails($$select cnh_number from public.drivers$$, 'permission denied', 'número da CNH não sai pela tabela');
select tst.check((select count(*) from public.drivers where id = '60000000-0000-0000-0000-0000000000d1') = 1, 'motorista ainda lê a própria ficha (sem a CNH)');
select tst.check((select rating_count from public.profiles where id = auth.uid()) = 0, 'usuário lê a própria nota');
select tst.fails($$select * from public.admin_driver_cnh()$$, 'administradores', 'só admin vê as CNHs');
select tst.as_user('60000000-0000-0000-0000-0000000000ad');
select tst.check((select cnh_number from public.admin_driver_cnh() where driver_id = '60000000-0000-0000-0000-0000000000d1') = '12345678900', 'admin vê a CNH pela função');
reset role;
