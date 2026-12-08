-- Teste do Velo 12: documentos, troca de veículo e resumo do motorista.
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
 ('50000000-0000-0000-0000-0000000000d1', 'd@t.com', '{"full_name":"Davi Souza","role":"driver"}'),
 ('50000000-0000-0000-0000-0000000000d2', 'e@t.com', '{"full_name":"Edu","role":"driver"}'),
 ('50000000-0000-0000-0000-0000000000a1', 'a@t.com', '{"full_name":"Ana"}'),
 ('50000000-0000-0000-0000-0000000000f1', 'x@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '50000000-0000-0000-0000-0000000000f1';
update public.drivers set status = 'approved', cnh_number = '12345678901', cnh_has_ear = true;
insert into public.vehicles (driver_id, plate, model, color, year) values
 ('50000000-0000-0000-0000-0000000000d1', 'CAR0001', 'HB20', 'Branco', 2021);

set role authenticated;

-- documentos
select tst.as_user('50000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.submit_document('cnh', '50000000-0000-0000-0000-0000000000d2/cnh.jpg')$$, 'não envia arquivo da pasta de outro motorista');
select tst.fails($$select public.submit_document('passaporte', '50000000-0000-0000-0000-0000000000d1/x.jpg')$$, 'tipo de documento inválido');
select tst.fails($$select public.submit_document('cnh', '50000000-0000-0000-0000-0000000000d1/cnh.jpg', current_date - 1)$$, 'documento vencido recusado');
select public.submit_document('cnh', '50000000-0000-0000-0000-0000000000d1/cnh.jpg', current_date + 300);
select public.submit_document('crlv', '50000000-0000-0000-0000-0000000000d1/crlv.jpg');
select tst.check((select count(*) = 2 from public.driver_documents), 'motorista vê os próprios 2 documentos');
select tst.check((select public.my_driver_summary()->'documents'->'cnh'->>'status' = 'pending'), 'CNH em análise no resumo');
select tst.fails($$select public.admin_review_document((select id from public.driver_documents limit 1), true)$$, 'motorista não aprova documento');

select tst.as_user('50000000-0000-0000-0000-0000000000d2');
select tst.check((select count(*) = 0 from public.driver_documents), 'outro motorista não vê documentos alheios');
select tst.as_user('50000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.submit_document('cnh', '50000000-0000-0000-0000-0000000000a1/cnh.jpg')$$, 'passageiro não envia documento');

select tst.as_user('50000000-0000-0000-0000-0000000000f1');
select tst.fails($$select public.admin_review_document((select id from public.driver_documents where doc_type='crlv'), false, '')$$, 'recusa exige motivo');
select public.admin_review_document((select id from public.driver_documents where doc_type='cnh'), true);
select public.admin_review_document((select id from public.driver_documents where doc_type='crlv'), false, 'Foto ilegível');
select tst.as_user('50000000-0000-0000-0000-0000000000d1');
select tst.check((select public.my_driver_summary()->'documents'->'crlv'->>'note' = 'Foto ilegível'), 'motorista vê o motivo da recusa');
select public.submit_document('crlv', '50000000-0000-0000-0000-0000000000d1/crlv2.jpg');
select tst.check((select status = 'pending' and note is null from public.driver_documents where doc_type='crlv'), 'reenvio volta para análise');

-- troca de veículo
select tst.fails($$select public.request_vehicle_change('XX1', 'Onix', 'Prata', 2022)$$, 'placa inválida');
select tst.fails($$select public.request_vehicle_change('ABC1D23', 'Onix', 'Prata', 2001)$$, 'carro velho demais');
select public.request_vehicle_change('abc-1d23', 'Onix', 'Prata', 2022);
select public.request_vehicle_change('ABC1D24', 'Onix', 'Prata', 2022);
select tst.check((select count(*) = 1 from public.vehicle_change_requests where status = 'pending' and plate = 'ABC1D24'), 'só o último pedido fica pendente');
select tst.check((select public.my_driver_summary()->'vehicle'->>'plate' = 'CAR0001'), 'segue com o carro atual até aprovar');

select tst.as_user('50000000-0000-0000-0000-0000000000f1');
select public.admin_review_vehicle_change((select id from public.vehicle_change_requests where status = 'pending'), true);
select tst.as_user('50000000-0000-0000-0000-0000000000d1');
select tst.check((select public.my_driver_summary()->'vehicle'->>'plate' = 'ABC1D24'), 'carro novo depois da aprovação');
select tst.check((select public.my_driver_summary()->'documents'->'crlv'->>'status' = 'rejected'), 'CRLV pede o do carro novo');
select tst.check((select public.my_driver_summary()->>'name' = 'Davi Souza' and (public.my_driver_summary()->>'rides_total')::int = 0
                  and public.my_driver_summary()->>'cnh_last4' = '8901'), 'resumo com nome, corridas e final da CNH');
select tst.check((select public.my_driver_summary()->'level'->>'level' is not null), 'resumo traz o nível');

select tst.as_user('50000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.my_driver_summary()$$, 'passageiro não tem resumo de motorista');
select tst.check((select count(*) = 0 from public.vehicle_change_requests), 'passageiro não vê pedidos de troca');
