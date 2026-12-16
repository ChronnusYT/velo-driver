-- Velo 51 - Correção pedido de corrida (coluna details)
-- Pode rodar mais de uma vez. Não apaga nada.
--
-- Erro no app ao pedir corrida (16/12/2026 19:05):
--   "Não foi possível pedir — column \"details\" does not exist"
--
-- Causa: a tabela public.fraud_flags tem a coluna jsonb chamada
-- "detail" (singular), mas as quatro funções guard do antifraude
-- (guard_ride_request, guard_ride_start, guard_ride_finish e
-- guard_ride_cancel) usam "details" (plural). No pedido, o INSERT
-- em rides dispara guard_ride_request, que faz SELECT de details
-- em fraud_flags sem tratamento de exceção — o erro aborta o
-- pedido. Nas outras três, o mesmo erro era engolido pelo
-- "exception when others", então as flags gps_divergente,
-- rota_desvio e cancelamentos_serie nunca eram gravadas.
--
-- Correção: trocar "details" por "detail" só dentro dessas quatro
-- funções, a partir da definição viva (pg_get_functiondef), sem
-- mudar tabela, painel nem comportamento. log_safety_event NÃO é
-- tocada: safety_events tem a coluna "details" de verdade.
--
-- Observação (sem ação aqui): rides tem dois triggers BEFORE
-- INSERT chamando guard_ride_request (before_ride_request_guard e
-- trg_guard_ride_request). A função é só leitura + pausa, então a
-- duplicidade é inofensiva; remover um deles é decisão à parte.

begin;

do $do$
declare
  v_fn text;
  d text;
begin
  foreach v_fn in array array[
    'guard_ride_request',
    'guard_ride_start',
    'guard_ride_finish',
    'guard_ride_cancel'
  ] loop
    if to_regprocedure(format('public.%I()', v_fn)) is null then
      raise exception 'Velo 51: função public.%() não encontrada — conferir o banco vivo', v_fn;
    end if;
    d := pg_get_functiondef(format('public.%I()', v_fn)::regprocedure);
    if position('details' in d) = 0 then
      continue;  -- já corrigida
    end if;
    d := regexp_replace(d, '\mdetails\M', 'detail', 'g');
    execute d;
  end loop;
end
$do$;

commit;

-- Conferência depois de aplicar (só leitura):
-- select p.proname from pg_proc p
--   join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public' and p.prosrc ilike '%details%';
--   -- esperado: só log_safety_event (safety_events.details existe)
-- select count(*) from public.fraud_flags;  -- tabela legível
-- Teste no celular: pedir corrida não pode mais dar o erro;
-- com a chuva de teste ligada, o preço segue com a dinâmica.
