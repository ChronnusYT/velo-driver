-- Velo 59 - Aviso de nova corrida mostra o ganho do motorista (19/12/2026)
--
-- Problema: a notificação de nova corrida (push) trazia no título o valor
-- que o PASSAGEIRO paga ("VELO Carro · R$ 21,40"). O motorista via/ouvia
-- o total, não o que ele recebe.
-- Correção: o título passa a ser "VELO Carro · Você recebe R$ 17,12"
-- (tarifa − comissão da corrida; se a corrida ainda não tiver a comissão
-- gravada, usa a comissão atual do painel).
--
-- Patch cirúrgico na função viva notify_ride_change (preserva os ajustes
-- dos Velo 25, 39 e 40). Trava: se o trecho esperado não existir, o
-- script para com erro e NADA muda. Pode rodar mais de uma vez.

-- ==================================================================
-- Query 1: troca o valor do título da notificação
-- ==================================================================
do $do$
declare
  d text;
  v_old text := '''title'', coalesce(v_cat, ''Nova corrida'') || '' · R$ '' || replace(to_char(new.fare_cents / 100.0, ''FM999990.00''), ''.'', '','')';
  v_new text := '''title'', coalesce(v_cat, ''Nova corrida'') || '' · Você recebe R$ '' || replace(to_char((new.fare_cents - coalesce(new.commission_cents, round(new.fare_cents * coalesce((select fs2.commission_pct from public.fare_settings fs2 where fs2.id = 1), 0) / 100)::integer)) / 100.0, ''FM999990.00''), ''.'', '','')';
begin
  if to_regprocedure('public.notify_ride_change()') is null then
    raise exception 'Velo 59: notify_ride_change não encontrada — conferir o banco antes de aplicar';
  end if;
  d := pg_get_functiondef('public.notify_ride_change()'::regprocedure);
  if position('Você recebe R$' in d) > 0 then return; end if;  -- já aplicado
  if position(v_old in d) = 0 then
    raise exception 'Velo 59: título esperado não achado em notify_ride_change — mande o resultado da Query 2 para ajustar o patch';
  end if;
  execute replace(d, v_old, v_new);
end
$do$;

-- ==================================================================
-- Query 2 (conferência, só leitura): deve mostrar "Você recebe R$"
-- ==================================================================
-- select position('Você recebe R$' in pg_get_functiondef('public.notify_ride_change()'::regprocedure)) > 0 as velo_59_ok;
