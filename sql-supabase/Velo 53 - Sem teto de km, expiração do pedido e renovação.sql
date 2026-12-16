-- Velo 53 - Sem teto de km, expiração do pedido e renovação
-- Pode rodar mais de uma vez. Não apaga dados.
-- Rodar ANTES do OTA do Pacote 51 (o app novo chama renew_ride_request;
-- sem este SQL, "Continuar procurando" mostra erro e o resto funciona).
--
-- 1) Remove o teto de 150 km de request_ride v1/v2/v3 (patch sobre a
--    definição viva): Mossoró -> Natal/Fortaleza/João Pessoa é válido.
--    Continua barrando coordenada inválida e destino colado na origem.
-- 2) Pedido 'requested' sem motorista expira em 10 minutos (3 min de
--    busca + renovações do passageiro): nunca mais trava a conta com
--    "Você já tem uma corrida em andamento" por pedido velho/zumbi.
--    cancelled_by fica NULL + motivo próprio: NÃO conta no cooldown
--    antifraude de cancelamentos do passageiro. Velo Coin volta pelo
--    trigger existente; o app é avisado pelo broadcast/poll.
-- 3) renew_ride_request: "Continuar procurando" renova requested_at e
--    o pedido volta a aparecer para os motoristas.
-- 4) accept_ride não aceita pedido vencido; list_open_rides_v2 usa a
--    mesma janela de 10 min sobre requested_at.

begin;

-- ---------- requested_at: quando o pedido entrou (ou voltou) na fila
alter table public.rides add column if not exists requested_at timestamptz;
update public.rides set requested_at = created_at where requested_at is null;
alter table public.rides alter column requested_at set default now();

-- ---------- expiração (cron + preguiçosa no caminho do passageiro)
create or replace function public.expire_stale_rides(p_passenger uuid default null)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  update public.rides
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = null,
         cancel_reason = 'sem_motorista_expirado'
   where status = 'requested'
     and driver_id is null
     and coalesce(requested_at, created_at) < now() - interval '10 minutes'
     and (p_passenger is null or passenger_id = p_passenger);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.expire_stale_rides(uuid) from public, anon, authenticated;

-- cron de 1 em 1 minuto (padrão idempotente do Velo 24)
do $do$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'velo_expira_pedidos';
    perform cron.schedule('velo_expira_pedidos', '* * * * *',
      'select public.expire_stale_rides()');
  else
    raise notice 'Velo 53: pg_cron ausente — expiração preguiçosa cobre o passageiro; habilitar pg_cron no painel';
  end if;
exception when others then
  raise notice 'Velo 53: cron não agendado (%); expiração preguiçosa ativa', sqlerrm;
end
$do$;

-- ---------- renovação pelo passageiro ("Continuar procurando")
create or replace function public.renew_ride_request(p_ride_id uuid)
returns boolean
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  perform public.expire_stale_rides(auth.uid());
  update public.rides
     set requested_at = now()
   where id = p_ride_id
     and passenger_id = auth.uid()
     and status = 'requested'
     and driver_id is null;
  get diagnostics v_n = row_count;
  if v_n = 0 then
    raise exception 'Este pedido já expirou ou foi aceito. Peça uma nova corrida.';
  end if;
  return true;
end;
$$;
revoke all on function public.renew_ride_request(uuid) from public, anon;
grant execute on function public.renew_ride_request(uuid) to authenticated;

-- ---------- patches sobre as definições vivas
do $do$
declare
  v_sig text;
  d text;
begin
  -- request_ride v1/v2/v3: fora o teto de 150 km; expira o próprio
  -- pedido velho antes da checagem de corrida ativa (preguiçosa).
  foreach v_sig in array array[
    'public.request_ride(double precision,double precision,text,double precision,double precision,text,text)',
    'public.request_ride_v2(double precision,double precision,text,double precision,double precision,text,text,text)',
    'public.request_ride_v3(double precision,double precision,text,double precision,double precision,text,text,text,jsonb)'
  ] loop
    if to_regprocedure(v_sig) is null then
      raise notice 'Velo 53: % não encontrada, pulando', v_sig;
      continue;
    end if;
    d := pg_get_functiondef(v_sig::regprocedure);
    d := regexp_replace(d,
      'if e\.distance_km > 150 then raise exception ''Destino fora da área atendida''; end if;',
      '-- Velo 53: sem teto de distância (intermunicipal válido)', 'g');
    if position('expire_stale_rides' in d) = 0 then
      d := regexp_replace(d, 'begin' || chr(10),
        'begin' || chr(10) || '  perform public.expire_stale_rides(auth.uid()); -- Velo 53' || chr(10), 1, 1);
    end if;
    execute d;
  end loop;

  -- get_active_ride: expira o pedido velho do próprio usuário e deixa
  -- de ser STABLE (agora escreve nessa expiração preguiçosa).
  if to_regprocedure('public.get_active_ride()') is not null then
    d := pg_get_functiondef('public.get_active_ride()'::regprocedure);
    d := replace(d, ' STABLE ', ' ');
    d := replace(d, ' stable ', ' ');
    if position('expire_stale_rides' in d) = 0 then
      d := regexp_replace(d, 'begin' || chr(10),
        'begin' || chr(10) || '  perform public.expire_stale_rides(v_uid); -- Velo 53' || chr(10), 1, 1);
    end if;
    execute d;
  end if;

  -- cancel_ride: motorista devolve à fila -> requested_at renova
  -- (senão a expiração mataria a corrida devolvida na hora).
  if to_regprocedure('public.cancel_ride(uuid,text)') is not null then
    d := pg_get_functiondef('public.cancel_ride(uuid,text)'::regprocedure);
    if position('requested_at' in d) = 0 then
      d := replace(d, 'status = ''requested'', driver_id = null',
                      'status = ''requested'', requested_at = now(), driver_id = null');
      d := replace(d, 'status=''requested'', driver_id=null',
                      'status=''requested'', requested_at=now(), driver_id=null');
      execute d;
    end if;
  end if;

  -- accept_ride: não aceita pedido vencido (janela de 10 min)
  if to_regprocedure('public.accept_ride(uuid)') is not null then
    d := pg_get_functiondef('public.accept_ride(uuid)'::regprocedure);
    if position('requested_at' in d) = 0 then
      d := replace(d, 'where id = p_ride_id and status = ''requested''',
        'where id = p_ride_id and status = ''requested'' and coalesce(requested_at, created_at) > now() - interval ''10 minutes''');
      execute d;
    end if;
  end if;

  -- list_open_rides_v2: janela de ofertas 15 -> 10 min sobre requested_at
  if to_regprocedure('public.list_open_rides_v2()') is not null then
    d := pg_get_functiondef('public.list_open_rides_v2()'::regprocedure);
    d := replace(d, 'created_at > now() - interval ''15 minutes''',
                    'coalesce(requested_at, created_at) > now() - interval ''10 minutes''');
    d := replace(d, 'r.created_at > now() - interval ''15 minutes''',
                    'coalesce(r.requested_at, r.created_at) > now() - interval ''10 minutes''');
    execute d;
  end if;
end
$do$;

commit;

-- Conferência depois de aplicar (só leitura):
-- select jobname, schedule from cron.job where jobname = 'velo_expira_pedidos';
-- select count(*) from public.rides where status = 'requested'
--   and coalesce(requested_at, created_at) < now() - interval '10 minutes';
--   -- esperado: 0 (estoque velho expira na primeira passada do cron)
-- select public.expire_stale_rides();  -- manual, se quiser forçar
-- Teste: pedir Mossoró -> Natal estima e pede sem "fora da área";
-- deixar um pedido 10 min sem renovar expira e libera novo pedido.
