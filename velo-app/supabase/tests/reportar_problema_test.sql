-- Teste do Velo 21: reportar problema no mapa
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
 ('90000000-0000-0000-0000-0000000000d1', 'r1@t.com', '{"full_name":"Rep Um","role":"driver"}'),
 ('90000000-0000-0000-0000-0000000000d2', 'r2@t.com', '{"full_name":"Rep Dois","role":"driver"}'),
 ('90000000-0000-0000-0000-0000000000d3', 'r3@t.com', '{"full_name":"Rep Tres","role":"driver"}'),
 ('90000000-0000-0000-0000-0000000000a1', 'rp@t.com', '{"full_name":"Passageiro"}'),
 ('90000000-0000-0000-0000-0000000000ad', 'ra@t.com', '{"full_name":"Admin"}');
update public.profiles set role = 'admin' where id = '90000000-0000-0000-0000-0000000000ad';
update public.drivers set status = 'approved' where id in ('90000000-0000-0000-0000-0000000000d1', '90000000-0000-0000-0000-0000000000d2', '90000000-0000-0000-0000-0000000000d3');

set role authenticated;
select tst.as_user('90000000-0000-0000-0000-0000000000a1');
select tst.fails($$select public.report_road('policia', -5.8, -35.2)$$, 'aprovado', 'passageiro não reporta');
select tst.check((select count(*) from public.road_reports_near(-5.8, -35.2)) = 0, 'passageiro não vê avisos');
select tst.fails($$select * from public.road_reports$$, 'permission denied', 'tabela não é lida direto');

select tst.as_user('90000000-0000-0000-0000-0000000000d1');
select tst.fails($$select public.report_road('ovni', -5.8, -35.2)$$, 'check', 'tipo inválido recusado');
select public.report_road('acidente', -5.8000, -35.2000);
select public.report_road('mapa', -5.81, -35.21, 'Rua não existe');

select tst.as_user('90000000-0000-0000-0000-0000000000d2');
select tst.check((select (public.report_road('acidente', -5.8010, -35.2010) ->> 'merged')::boolean), 'mesmo aviso perto vira confirmação');
select tst.check((select count(*) from public.road_reports_near(-5.8, -35.2)) = 1, 'outro motorista vê 1 aviso (problema no mapa não aparece)');
select tst.check((select confirms from public.road_reports_near(-5.8, -35.2)) = 1, 'confirmação contada');

select public.vote_road_report((select id from public.road_reports_near(-5.8, -35.2) limit 1), false);
select tst.as_user('90000000-0000-0000-0000-0000000000d3');
select public.vote_road_report((select id from public.road_reports_near(-5.8, -35.2) limit 1), false);
select tst.check((select count(*) from public.road_reports_near(-5.8, -35.2)) = 0, 'duas negativas apagam o aviso');

select tst.as_user('90000000-0000-0000-0000-0000000000d1');
select tst.check((select count(*) from public.my_road_reports()) = 2, 'minhas contribuições lista os 2 avisos');
select tst.fails($$select * from public.admin_road_reports()$$, 'administradores', 'motorista não usa função do painel');
select tst.as_user('90000000-0000-0000-0000-0000000000ad');
select tst.check((select count(*) from public.admin_road_reports() where kind = 'mapa') = 1, 'painel recebe o problema no mapa');
reset role;
