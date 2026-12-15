-- Teste do Velo 40: áreas bloqueadas, checklist da moto e tentativas da selfie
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
 ('a4000000-0000-0000-0000-0000000000a1', 'ap1@t.com', '{"full_name":"Passageiro Area"}'),
 ('a4000000-0000-0000-0000-0000000000d1', 'ad1@t.com', '{"full_name":"Motorista Carro","role":"driver"}'),
 ('a4000000-0000-0000-0000-0000000000d2', 'ad2@t.com', '{"full_name":"Motorista Moto","role":"driver"}');
update public.drivers set status = 'approved', docs_required = false, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{carro}'
 where id = 'a4000000-0000-0000-0000-0000000000d1';
update public.drivers set status = 'approved', docs_required = false, lat = -5.80, lng = -35.21,
       location_updated_at = now(), categories = '{moto}'
 where id = 'a4000000-0000-0000-0000-0000000000d2';
insert into public.vehicles (driver_id, plate, model, color) values
 ('a4000000-0000-0000-0000-0000000000d1', 'AAA1A11', 'Argo', 'Branco'),
 ('a4000000-0000-0000-0000-0000000000d2', 'MMM1M11', 'CG 160', 'Preta');

set role authenticated;

-- checklist da moto
select tst.as_user('a4000000-0000-0000-0000-0000000000d1');
select tst.check((public.my_moto_check() ->> 'required')::boolean = false, 'motorista de carro não precisa do checklist');
select public.set_driver_online(true, -5.80, -35.21);
select tst.check((select is_online from public.drivers where id = 'a4000000-0000-0000-0000-0000000000d1'), 'carro fica online sem checklist');

select tst.as_user('a4000000-0000-0000-0000-0000000000d2');
select tst.check((public.my_moto_check() ->> 'required')::boolean, 'motorista de moto precisa do checklist');
select tst.fails($$select public.set_driver_online(true, -5.80, -35.21)$$, 'CHECKLIST_MOTO', 'moto sem checklist não fica online');
select tst.fails($$select public.submit_moto_checklist(true, true, false)$$, 'sapato', 'checklist incompleto é recusado');
select public.submit_moto_checklist(true, true, true);
select tst.check((public.my_moto_check() ->> 'done')::boolean, 'checklist do dia registrado');
select public.set_driver_online(true, -5.80, -35.21);
select tst.check((select is_online from public.drivers where id = 'a4000000-0000-0000-0000-0000000000d2'), 'moto com checklist fica online');

-- áreas bloqueadas
select tst.as_user('a4000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.add_blocked_area('Longe', -5.84, -35.20, 50)$$, 'Tamanho', 'área pequena demais é recusada');
select public.add_blocked_area('Bairro do destino', -5.84, -35.20, 800);
select tst.check((select count(*) from public.my_blocked_areas()) = 1, 'área bloqueada salva');

select tst.as_user('a4000000-0000-0000-0000-0000000000a1');
select public.request_ride_v3(-5.80, -35.21, 'Casa', -5.84, -35.20, 'Shopping', 'pix', 'carro', '[]');

select tst.as_user('a4000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) from public.list_open_rides_v6()) = 0, 'corrida com destino na área bloqueada não aparece');
select public.remove_blocked_area((select id from public.my_blocked_areas() limit 1));
select tst.check((select count(*) from public.list_open_rides_v6()) = 1, 'sem a área, a corrida volta a aparecer');

-- área de outro motorista não é visível nem removível
select public.add_blocked_area('Minha área', -5.70, -35.10, 500);
select tst.as_user('a4000000-0000-0000-0000-0000000000d2');
select tst.check((select count(*) from public.my_blocked_areas()) = 0, 'motorista não vê áreas de outro');
reset role;
select tst.check(not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
  where n.nspname = 'public' and c.relname = 'driver_blocked_areas'
    and has_table_privilege('authenticated', c.oid, 'select')), 'tabela de áreas sem leitura direta');

-- selfie: nova tentativa e bloqueio na 3ª recusa
update public.fare_settings set daily_selfie_mode = 'review_after';
insert into public.driver_daily_checks (driver_id, day, file_path, status, attempts)
values ('a4000000-0000-0000-0000-0000000000d1', public.velo_today(), 'a4000000-0000-0000-0000-0000000000d1/x.jpg', 'rejected', 1);
update public.drivers set is_online = false where id = 'a4000000-0000-0000-0000-0000000000d1';
set role authenticated;
select tst.as_user('a4000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.set_driver_online(true, -5.80, -35.21)$$, 'SELFIE_RECUSADA', 'selfie recusada pede outra');
select public.submit_daily_selfie('a4000000-0000-0000-0000-0000000000d1/y.jpg');
select tst.check((public.my_daily_check() ->> 'attempts')::int = 2, 'nova selfie conta como 2ª tentativa');
reset role;
update public.driver_daily_checks set status = 'rejected', attempts = 3 where driver_id = 'a4000000-0000-0000-0000-0000000000d1';
set role authenticated;
select tst.as_user('a4000000-0000-0000-0000-0000000000d1');
select tst.check((public.my_daily_check() ->> 'blocked')::boolean, 'na 3ª recusa fica bloqueado');
select tst.fails($$select public.submit_daily_selfie('a4000000-0000-0000-0000-0000000000d1/z.jpg')$$, 'SELFIE_BLOQUEADA', 'bloqueado não envia outra selfie hoje');
select tst.fails($$select public.set_driver_online(true, -5.80, -35.21)$$, 'SELFIE_BLOQUEADA', 'bloqueado não fica online hoje');
reset role;
update public.fare_settings set daily_selfie_mode = 'off';
