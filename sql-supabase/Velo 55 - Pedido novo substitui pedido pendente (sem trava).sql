-- Velo 55 - Pedido novo substitui pedido pendente (sem trava)
-- Pode rodar mais de uma vez. Não apaga dados. Transacional: se
-- qualquer trava/âncora divergir, nada muda.
--
-- Ordem: aplicar DEPOIS do Velo 53 e do Velo 54. Se rodar antes do
-- Velo 54, request_ride_v4 ainda não existe: este SQL avisa (notice),
-- patcha v1/v2/v3, e o Velo 54 depois clona a v3 JÁ patchada, então
-- a v4 nasce com a substituição; reaplicar o Velo 55 após o 54 é
-- inofensivo (idempotente) e recomendado para conferir. Independe do
-- OTA do Pacote 53: é só servidor, app antigo já se beneficia.
--
-- Pedido do dono (16/12/2026): "Não é pra existir esta trava. Caso
-- usuário chamou e se deu um bug, o usuário fecha o aplicativo
-- completo e retorna a realizar chamadas."
--
-- 1) Pedido novo SUBSTITUI pedido pendente: request_ride v1/v2/v3/v4,
--    antes da checagem de corrida ativa, cancelam automaticamente
--    TODOS os pedidos 'requested' sem motorista do próprio
--    passageiro (inclusive duplicados antigos), com cancelled_by
--    NULL e motivo 'substituido_por_novo_pedido'. Nunca ficam dois
--    'requested' abertos do mesmo passageiro após o pedido.
--    - NÃO conta no cooldown antifraude nem gera flag: conferido no
--      Velo 44, guard_ride_request e flag_cancel_series só contam
--      status='cancelled' AND cancelled_by = passenger_id; NULL fica
--      fora dos dois (mesmo padrão da expiração do Velo 53).
--    - Velo Coin volta pelo trigger existente (refund_velo_coin,
--      BEFORE UPDATE OF status, Velo 37), como em qualquer
--      cancelamento. O app/motoristas são avisados pelo
--      broadcast/poll de sempre (a corrida some das ofertas).
--    - Se o pedido novo falhar depois (categoria, antifraude
--      AGUARDE, etc.), a transação inteira volta atrás e o pedido
--      pendente antigo continua aberto: ninguém perde o lugar por
--      um pedido novo inválido/bloqueado.
--    - O limite antifraude de PEDIDOS por janela (guard_ride_request)
--      continua valendo para o pedido novo, como hoje.
-- 2) Corrida accepted/arriving/in_progress CONTINUA bloqueando com a
--    mensagem atual 'Você já tem uma corrida em andamento' (o app
--    leva o usuário à corrida ativa). Só o 'requested' sem motorista
--    deixou de travar. ('requested' com driver_id preenchido, estado
--    inconsistente que não deveria existir, também continua
--    bloqueando: a substituição só cancela sem motorista.)
-- 3) Carro no mapa: nearby_drivers deixa de excluir o próprio
--    usuário. Quem também está online como motorista aprovado vê o
--    próprio carro no mapa de passageiro (como na 99/Uber), com a
--    MESMA regra de todos: raio search_radius_km, posição < 5 min,
--    sem corrida ativa como motorista, limite 20, posição
--    arredondada a 4 casas. Privacidade: nenhuma mudança para
--    terceiros; o usuário só passa a ver a si mesmo.
-- 4) card_drivers_nearby idem: a própria maquininha passa a contar
--    para si mesmo (senão o mapa mostra o carro, mas o aviso diz
--    "sem maquininha por perto" — contraditório, e no piloto com 1
--    motorista impede testar o fluxo de cartão como passageiro).
--    A contagem é só informativa e nunca garantiu que o motorista
--    atribuído teria maquininha.
--
-- Não muda: estimativa (nenhuma função de preço é tocada), dinâmica,
-- tarifa longa v4, expiração preguiçosa/cron do Velo 53,
-- renew_ride_request (pedido renovado pode ser substituído por um
-- pedido novo, que é exatamente o comportamento pedido), guard
-- triggers antifraude, accept_ride/list_open_rides.

begin;

-- ------------------------------------------------------------------
-- 1) Cancelamento interno dos pedidos pendentes do passageiro.
--    Padrão do expire_stale_rides (Velo 53), sem a condição de idade:
--    substitui na hora, tenha o pedido 10 segundos ou 10 minutos.
--    Advisory lock transacional por passageiro: dois pedidos novos
--    simultâneos do mesmo passageiro (toque duplo, dois aparelhos)
--    serializam — o segundo espera o primeiro confirmar, cancela o
--    'requested' dele e insere o seu. Sem isso, os dois poderiam
--    passar pela checagem e inserir dois 'requested' abertos.
--    Contra accept_ride não precisa de lock próprio: o UPDATE só
--    cancela status='requested' AND driver_id IS NULL e trava a
--    linha; se o motorista aceitar primeiro, a linha muda de status
--    e este UPDATE não a cancela (a checagem seguinte bloqueia com
--    a mensagem de corrida em andamento, como deve ser).
-- ------------------------------------------------------------------
create or replace function public.cancel_pending_requests(
  p_passenger uuid,
  p_reason text default 'substituido_por_novo_pedido')
returns integer
language plpgsql security definer set search_path = ''
as $$
declare v_n integer;
begin
  if p_passenger is null then return 0; end if;
  perform pg_advisory_xact_lock(
    hashtextextended('velo_request:' || p_passenger::text, 0));
  update public.rides
     set status = 'cancelled',
         cancelled_at = now(),
         cancelled_by = null,
         cancel_reason = p_reason
   where passenger_id = p_passenger
     and status = 'requested'
     and driver_id is null;
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;
revoke all on function public.cancel_pending_requests(uuid, text)
  from public, anon, authenticated;

-- ------------------------------------------------------------------
-- 2) Patch das request_ride* vivas: chamar a substituição logo
--    antes da checagem de corrida ativa (depois das validações de
--    login/pagamento/coordenadas, que ficam antes dela no corpo).
--    Âncoras e travas:
--    - mensagem 'Você já tem uma corrida em andamento' exatamente
--      1x no corpo, senão aborta (corpo vivo divergiu do conhecido);
--    - âncora principal: o "if exists (... passenger_id = v_uid ...
--      status in ('requested', ...)) then" dessa checagem, 1x;
--    - reserva: a linha do expire_stale_rides do Velo 53, 1x (a
--      substituição entra logo depois da expiração preguiçosa);
--    - nenhuma das duas: aborta tudo, conferir pg_get_functiondef.
--    Já patchada (reaplicação, ou v4 clonada de v3 patchada): pula.
-- ------------------------------------------------------------------
do $do$
declare
  v_sig text;
  v_required boolean;
  d text;
  v_msg text := 'Você já tem uma corrida em andamento';
  v_anchor text :=
    '(if exists \(select 1 from public\.rides where passenger_id = v_uid'
    || '[[:space:]]+and status in \(''requested'', ''accepted'', '
    || '''arriving'', ''in_progress''\)\) then)';
  v_expire text := 'perform public.expire_stale_rides(auth.uid()); -- Velo 53';
  v_call text :=
    'perform public.cancel_pending_requests(v_uid);'
    || ' -- Velo 55: pedido novo substitui o pendente';
  v_n integer;
begin
  foreach v_sig in array array[
    'public.request_ride(double precision,double precision,text,double precision,double precision,text,text)',
    'public.request_ride_v2(double precision,double precision,text,double precision,double precision,text,text,text)',
    'public.request_ride_v3(double precision,double precision,text,double precision,double precision,text,text,text,jsonb)',
    'public.request_ride_v4(double precision,double precision,text,double precision,double precision,text,text,text,jsonb,numeric,numeric)'
  ] loop
    -- v3 é a função viva principal: sem ela, aborta. v1/v2 são
    -- legado (podem ter sido removidas) e a v4 pode ainda não
    -- existir (Velo 54 não aplicado): ausência vira notice.
    v_required := v_sig like '%request_ride_v3(%';
    if to_regprocedure(v_sig) is null then
      if v_required then
        raise exception 'Velo 55: % não encontrada — conferir o banco vivo antes de aplicar', v_sig;
      elsif v_sig like '%request_ride_v4(%' then
        raise notice 'Velo 55: request_ride_v4 ainda não existe (Velo 54 não aplicado) — patchando v1/v2/v3; reaplicar o Velo 55 depois do Velo 54 para conferir';
      else
        raise notice 'Velo 55: % não encontrada, pulando', v_sig;
      end if;
      continue;
    end if;

    d := pg_get_functiondef(v_sig::regprocedure);

    if position('cancel_pending_requests' in d) > 0 then
      raise notice 'Velo 55: % já tem a substituição, pulando', v_sig;
      continue;
    end if;

    v_n := (length(d) - length(replace(d, v_msg, ''))) / length(v_msg);
    if v_n <> 1 then
      raise exception 'Velo 55: mensagem de corrida ativa achada % vez(es) em %, esperado 1 — conferir pg_get_functiondef', v_n, v_sig;
    end if;

    if regexp_count(d, v_anchor) = 1 then
      d := regexp_replace(d, v_anchor, v_call || chr(10) || '  \1', 1, 1);
    elsif (length(d) - length(replace(d, v_expire, ''))) / length(v_expire) = 1 then
      d := replace(d, v_expire, v_expire || chr(10) || '  ' || v_call);
    else
      raise exception 'Velo 55: âncora da checagem de corrida ativa não achada em % — conferir pg_get_functiondef e ajustar o patch', v_sig;
    end if;

    -- conferência do resultado antes de executar
    if (length(d) - length(replace(d, 'cancel_pending_requests', '')))
         / length('cancel_pending_requests') <> 1
       or (length(d) - length(replace(d, v_msg, ''))) / length(v_msg) <> 1 then
      raise exception 'Velo 55: patch de % produziu corpo inesperado — abortando', v_sig;
    end if;

    execute d;
    raise notice 'Velo 55: % patchada (pedido novo substitui o pendente)', v_sig;
  end loop;
end
$do$;

-- ------------------------------------------------------------------
-- 3) nearby_drivers / card_drivers_nearby: remover SÓ a autoexclusão
--    "and d.id <> auth.uid()" da definição viva (Velo 50). Travas:
--    função ausente aborta; âncoras do Velo 50 (search_radius_km,
--    posição < 5 min; limite 20 no mapa) ausentes abortam, para não
--    patchar uma versão desconhecida; autoexclusão já removida
--    (reaplicação) pula com notice; autoexclusão duplicada aborta.
-- ------------------------------------------------------------------
do $do$
declare
  v_sig text;
  d text;
  v_self text := 'and[[:space:]]+d\.id[[:space:]]*<>[[:space:]]*auth\.uid\(\)';
  v_n integer;
begin
  foreach v_sig in array array[
    'public.nearby_drivers(double precision,double precision)',
    'public.card_drivers_nearby(double precision,double precision)'
  ] loop
    if to_regprocedure(v_sig) is null then
      raise exception 'Velo 55: % não encontrada — conferir o banco vivo antes de aplicar', v_sig;
    end if;
    d := pg_get_functiondef(v_sig::regprocedure);

    if position('search_radius_km' in d) = 0
       or position('interval ''5 minutes''' in d) = 0
       or (v_sig like '%nearby_drivers%' and position('limit 20' in d) = 0) then
      raise exception 'Velo 55: % sem as âncoras do Velo 50 (search_radius_km / 5 min / limit 20) — aplicar o Velo 50 antes ou conferir pg_get_functiondef', v_sig;
    end if;

    v_n := regexp_count(d, v_self);
    if v_n = 0 then
      raise notice 'Velo 55: % já sem autoexclusão, pulando', v_sig;
      continue;
    elsif v_n > 1 then
      raise exception 'Velo 55: autoexclusão achada % vez(es) em %, esperado 1 — conferir pg_get_functiondef', v_n, v_sig;
    end if;

    -- remove a linha inteira da autoexclusão (com a quebra de linha)
    d := regexp_replace(d, '[[:space:]]*' || v_self || '[[:space:]]*' || chr(10),
                        chr(10), 1, 1);
    if regexp_count(d, v_self) <> 0 then
      -- forma inesperada (ex.: na mesma linha de outra condição):
      -- remove só a condição, mantendo o restante da linha
      d := regexp_replace(d, v_self, 'and true -- Velo 55: inclui o próprio carro', 1, 1);
    end if;
    if regexp_count(d, v_self) <> 0 then
      raise exception 'Velo 55: não consegui remover a autoexclusão de % — abortando', v_sig;
    end if;

    execute d;
    raise notice 'Velo 55: % patchada (inclui o próprio carro)', v_sig;
  end loop;
end
$do$;

commit;

-- ==================================================================
-- Conferências depois de aplicar (só leitura; descomentar p/ rodar).
-- ==================================================================

-- Funções patchadas contêm a substituição / não contêm autoexclusão:
-- select p.oid::regprocedure,
--        position('cancel_pending_requests' in pg_get_functiondef(p.oid)) > 0
--          as substitui_pendente,
--        position('d.id <> auth.uid()' in pg_get_functiondef(p.oid)) > 0
--          as ainda_exclui_o_proprio
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public'
--    and p.proname in ('request_ride', 'request_ride_v2',
--                      'request_ride_v3', 'request_ride_v4',
--                      'nearby_drivers', 'card_drivers_nearby',
--                      'cancel_pending_requests')
--  order by 1;
-- Esperado: request_ride* com substitui_pendente = true (v4 só após
-- o Velo 54); nearby_drivers/card_drivers_nearby com
-- ainda_exclui_o_proprio = false; cancel_pending_requests presente.

-- Assinaturas (conferir que nada mudou de assinatura):
-- select p.oid::regprocedure
--   from pg_proc p join pg_namespace n on n.oid = p.pronamespace
--  where n.nspname = 'public'
--    and p.proname in ('request_ride', 'request_ride_v2',
--                      'request_ride_v3', 'request_ride_v4',
--                      'nearby_drivers', 'card_drivers_nearby',
--                      'cancel_pending_requests', 'expire_stale_rides',
--                      'renew_ride_request')
--  order by 1;

-- Simulação de duplicados: passageiros com mais de um 'requested'
-- aberto hoje (estoque antigo; após o Velo 55, o próximo pedido de
-- cada um cancela todos os pendentes e deixa só o novo):
-- select passenger_id, count(*) as pedidos_abertos
--   from public.rides
--  where status = 'requested' and driver_id is null
--  group by passenger_id
-- having count(*) > 1
--  order by 2 desc;
-- Esperado após uso normal: nenhuma linha nova surgindo; linhas
-- antigas somem no próximo pedido do passageiro ou na expiração
-- de 10 min do Velo 53.

-- Substituições já ocorridas e prova de que não contam no cooldown
-- (cancelled_by NULL nunca casa com cancelled_by = passenger_id):
-- select count(*) as substituidos,
--        count(*) filter (where cancelled_by = passenger_id)
--          as contariam_no_cooldown
--   from public.rides
--  where status = 'cancelled'
--    and cancel_reason = 'substituido_por_novo_pedido';
-- Esperado: contariam_no_cooldown = 0 sempre.

-- nearby_drivers sem a autoexclusão (definição viva):
-- select position('d.id <> auth.uid()'
--          in pg_get_functiondef(
--            'public.nearby_drivers(double precision,double precision)'
--              ::regprocedure)) as posicao_autoexclusao;
-- Esperado: 0.
-- Teste no celular: online como motorista aprovado, abrir o mapa
-- como passageiro no mesmo aparelho: o próprio carro aparece
-- (posição atualizada há menos de 5 min e sem corrida ativa).
-- Teste da trava: pedir corrida, fechar o app sem cancelar, abrir
-- e pedir outra: o pedido novo entra, o antigo vira 'cancelled'
-- com motivo 'substituido_por_novo_pedido', sem erro de corrida
-- em andamento e sem cooldown.
