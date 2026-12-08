-- Teste do Velo 20: selfie do dia antes de ficar online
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

insert into auth.users (id, email, raw_user_meta_data) values
 ('80000000-0000-0000-0000-0000000000d1', 'sd@t.com', '{"full_name":"Selfie Motorista","role":"driver"}'),
 ('80000000-0000-0000-0000-0000000000ad', 'sa@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '80000000-0000-0000-0000-0000000000ad';
update public.drivers set status = 'approved', docs_required = false where id = '80000000-0000-0000-0000-0000000000d1';
insert into public.vehicles (driver_id, plate, model, color, year) values ('80000000-0000-0000-0000-0000000000d1', 'ABC1D23', 'Onix', 'Prata', 2021);

select tst.check((select daily_selfie_mode from public.fare_settings where id = 1) = 'review_after', 'padrão: conferir depois');

set role authenticated;
select tst.as_user('80000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.set_driver_online(true, -5.79, -35.21)$$, 'SELFIE_DO_DIA', 'sem selfie não fica online');
select tst.fails($$select public.submit_daily_selfie('outro/x.jpg')$$, 'inválido', 'arquivo de outra pasta recusado');
select public.submit_daily_selfie('80000000-0000-0000-0000-0000000000d1/daily-1.jpg');
select public.set_driver_online(true, -5.79, -35.21);
reset role;
select tst.check((select is_online from public.drivers where id = '80000000-0000-0000-0000-0000000000d1'), 'com selfie fica online na hora (conferir depois)');

-- admin recusa: motorista sai do ar e não volta hoje
set role authenticated;
select tst.as_user('80000000-0000-0000-0000-0000000000d1');
select tst.fails($$select * from public.admin_daily_checks()$$, 'administradores', 'motorista não vê o painel');
select tst.as_user('80000000-0000-0000-0000-0000000000ad');
select tst.check((select count(*) from public.admin_daily_checks()) = 1, 'painel lista a selfie de hoje');
select tst.fails($$select public.admin_review_daily_check((select id from public.driver_daily_checks limit 1), false)$$, 'motivo', 'recusar exige motivo');
select public.admin_review_daily_check((select id from public.driver_daily_checks limit 1), false, 'Não é a mesma pessoa');
reset role;
select tst.check(not (select is_online from public.drivers where id = '80000000-0000-0000-0000-0000000000d1'), 'recusada: motorista sai do ar');
set role authenticated;
select tst.as_user('80000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.set_driver_online(true, -5.79, -35.21)$$, 'SELFIE_RECUSADA', 'recusada: não volta a ficar online');

-- modo aprovar antes
select tst.as_user('80000000-0000-0000-0000-0000000000ad');
select public.admin_set_selfie_mode('approve_first');
select tst.as_user('80000000-0000-0000-0000-0000000000d1');
select public.submit_daily_selfie('80000000-0000-0000-0000-0000000000d1/daily-2.jpg');
select tst.fails($$select public.set_driver_online(true, -5.79, -35.21)$$, 'SELFIE_EM_ANALISE', 'aprovar antes: espera a equipe');
select tst.as_user('80000000-0000-0000-0000-0000000000ad');
select public.admin_review_daily_check((select id from public.driver_daily_checks limit 1), true);
select tst.as_user('80000000-0000-0000-0000-0000000000d1');
select public.set_driver_online(true, -5.79, -35.21);
select tst.check((public.my_daily_check() ->> 'status') = 'approved', 'aprovada: fica online');
reset role;
