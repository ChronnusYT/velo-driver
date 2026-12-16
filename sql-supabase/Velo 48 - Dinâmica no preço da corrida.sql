-- Velo 48 - Dinâmica no preço da corrida
-- Pode rodar mais de uma vez. Não apaga nada.
--
-- Liga o multiplicador por regras (Velo 45/47, dynamic_rules_*) no preço:
--   estimativa (estimate_fares_v3) e pedido (request_ride_v3) aplicam o
--   multiplicador UMA vez sobre o valor base (que já inclui paradas e o
--   mínimo da categoria). O adicional vai em surge_cents, coluna que o
--   app já exibe ("Alta procura +R$ X" / "⚡ Dinâmica +R$ X"), então não
--   precisa de OTA novo. Comissão de 15% sobre o total com dinâmica
--   (motorista fica com 85% do total). Velo Coin continua até 50% da
--   tarifa final (use_velo_coin não muda).
--
-- O surge antigo por quadra (Velo 14) NÃO soma mais nas corridas novas:
-- somar os dois estouraria o teto de 1,8x e cobraria dinâmica em dobro.
-- Tabelas/painel do surge antigo ficam intactos; corridas das funções
-- reserva (request_ride v1/v2, app antigo) seguem como hoje.
--
-- ANTES de rodar: conferir as funções vivas (pg_get_functiondef de
-- estimate_fares_v3, request_ride_v3, apply_surge, estimate_fare) e
-- select public.dynamic_rules_multiplier(); — ver README-INTEGRACAO.md.
-- Os patches abaixo têm trava: se o trecho esperado não existir no
-- corpo vivo, o SQL aborta inteiro e nada muda. Atenção: replace()
-- troca TODAS as ocorrências — na conferência prévia, confirmar que
-- cada trecho-âncora (inclusive 'return r;') aparece uma única vez no
-- corpo vivo de request_ride_v3, como no arquivo do repo.

begin;

-- 1) Auditoria na corrida: multiplicador, adicional e motivos aplicados.
--    Nulo/0/'[]' = corrida antiga ou de função reserva (sem dinâmica nova).
alter table public.rides add column if not exists dynamic_multiplier numeric(4,2);
alter table public.rides add column if not exists dynamic_cents integer not null default 0;
alter table public.rides add column if not exists dynamic_reasons jsonb not null default '[]'::jsonb;

-- 2) Estimativa exibida: base (com paradas e mínimo) x multiplicador.
--    Mesma assinatura e mesmas colunas de retorno da v3 atual; o
--    adicional sai em surge_cents para o selo que o app já mostra.
create or replace function public.estimate_fares_v3(
  p_origin_lat double precision, p_origin_lng double precision,
  p_dest_lat   double precision, p_dest_lng   double precision,
  p_stops      jsonb default '[]'::jsonb)
returns table (
  category text, name text, description text, active boolean,
  fare_cents integer, distance_km numeric, est_minutes integer,
  drivers_nearby integer, eta_minutes integer, surge_cents integer)
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_mult numeric;
begin
  if v_uid is null then raise exception 'Faça login'; end if;
  if not exists (select 1 from public.demand_pings where user_id = v_uid and created_at > now() - interval '2 minutes') then
    insert into public.demand_pings (user_id, lat, lng) values (v_uid, p_origin_lat, p_origin_lng);
  end if;
  -- Velo 48: multiplicador por regras (teto e piso 1,0x dentro da função)
  v_mult := coalesce((public.dynamic_rules_multiplier(p_origin_lat, p_origin_lng)->>'multiplier')::numeric, 1.0);
  return query
  select e.category, e.name, e.description, e.active,
         round(e.fare_cents * v_mult)::integer,
         e.distance_km, e.est_minutes, e.drivers_nearby, e.eta_minutes,
         round(e.fare_cents * v_mult)::integer - e.fare_cents
    from public.estimate_fares_stops(p_origin_lat, p_origin_lng, p_dest_lat, p_dest_lng, p_stops) e;
end;
$$;
revoke execute on function public.estimate_fares_v3(double precision, double precision, double precision, double precision, jsonb) from public, anon;
grant execute on function public.estimate_fares_v3(double precision, double precision, double precision, double precision, jsonb) to authenticated;

-- 3) Estimativa reserva (só Carro, sem paradas): mesmo multiplicador,
--    para nunca mostrar preço menor que o cobrado. Patch com trava.
do $do$
declare d text;
begin
  if to_regprocedure('public.estimate_fare(double precision,double precision,double precision,double precision)') is null then
    raise exception 'Velo 48: estimate_fare não encontrada — conferir o banco vivo antes de aplicar';
  end if;
  d := pg_get_functiondef('public.estimate_fare(double precision,double precision,double precision,double precision)'::regprocedure);
  if position('dynamic_rules_multiplier' in d) > 0 then return; end if;  -- já aplicado
  if position('return query select v_km, v_min, v_fare;' in d) = 0 then
    raise exception 'Velo 48: trecho esperado não achado em estimate_fare — conferir pg_get_functiondef e ajustar o patch';
  end if;
  d := replace(d, 'return query select v_km, v_min, v_fare;',
    'return query select v_km, v_min, round(v_fare * coalesce((public.dynamic_rules_multiplier(p_origin_lat, p_origin_lng)->>''multiplier'')::numeric, 1.0))::integer; -- Velo 48');
  execute d;
end
$do$;

-- 4) Pedido/cobrança: patch cirúrgico no request_ride_v3 vivo (preserva
--    'card' do Velo 39 e qualquer ajuste já aplicado). Calcula o
--    multiplicador uma vez, grava tarifa final, comissão de 15% sobre o
--    total e as colunas de auditoria. Trava: trecho ausente = aborta tudo.
do $do$
declare d text;
begin
  if to_regprocedure('public.request_ride_v3(double precision,double precision,text,double precision,double precision,text,text,text,jsonb)') is null then
    raise exception 'Velo 48: request_ride_v3 não encontrada — conferir o banco vivo antes de aplicar';
  end if;
  d := pg_get_functiondef('public.request_ride_v3(double precision,double precision,text,double precision,double precision,text,text,text,jsonb)'::regprocedure);
  if position('dynamic_rules_multiplier' in d) > 0 then return; end if;  -- já aplicado
  if position('e.distance_km, e.est_minutes, e.fare_cents,' in d) = 0
     or position('round(e.fare_cents * s.commission_pct / 100)::integer' in d) = 0
     or position('payment_method, category, stops)' in d) = 0
     or position('p_payment_method, p_category, v_stops)' in d) = 0
     or position('select * into s from public.fare_settings where id = 1;' in d) = 0 then
    raise exception 'Velo 48: trecho esperado não achado em request_ride_v3 — conferir pg_get_functiondef e ajustar o patch';
  end if;
  -- declarações novas logo após a leitura do fare_settings
  d := replace(d, 'select * into s from public.fare_settings where id = 1;',
    'select * into s from public.fare_settings where id = 1;' || chr(10) ||
    '  -- Velo 48: dinâmica por regras, aplicada uma única vez sobre a base' || chr(10) ||
    '  declare v_dyn jsonb := public.dynamic_rules_multiplier(p_origin_lat, p_origin_lng);' || chr(10) ||
    '          v_mult numeric := coalesce((v_dyn->>''multiplier'')::numeric, 1.0);' || chr(10) ||
    '          v_fare integer := round(e.fare_cents * v_mult)::integer;' || chr(10) ||
    '  begin');
  -- tarifa e comissão sobre o total com dinâmica
  d := replace(d, 'e.distance_km, e.est_minutes, e.fare_cents,',
                  'e.distance_km, e.est_minutes, v_fare,');
  d := replace(d, 'round(e.fare_cents * s.commission_pct / 100)::integer',
                  'round(v_fare * s.commission_pct / 100)::integer');
  -- colunas de auditoria + adicional em surge_cents (selo do app)
  d := replace(d, 'payment_method, category, stops)',
                  'payment_method, category, stops, surge_cents, dynamic_multiplier, dynamic_cents, dynamic_reasons)');
  d := replace(d, 'p_payment_method, p_category, v_stops)',
                  'p_payment_method, p_category, v_stops, v_fare - e.fare_cents, v_mult, v_fare - e.fare_cents, coalesce(v_dyn->''reasons'', ''[]''::jsonb))');
  -- fecha o bloco declare/begin aberto acima, antes do return final
  if position('return r;' in d) = 0 then
    raise exception 'Velo 48: return r não achado em request_ride_v3 — conferir pg_get_functiondef';
  end if;
  d := replace(d, 'return r;', 'end;' || chr(10) || '  return r;');
  execute d;
end
$do$;

-- 5) Surge antigo não soma em corrida que já passou pela dinâmica nova
--    (evita cobrança em dobro). Funções reserva seguem como hoje.
do $do$
declare d text;
begin
  if to_regprocedure('public.apply_surge()') is null then
    raise exception 'Velo 48: apply_surge não encontrada — conferir o banco vivo antes de aplicar';
  end if;
  d := pg_get_functiondef('public.apply_surge()'::regprocedure);
  if position('dynamic_multiplier is not null' in d) > 0 then return; end if;  -- já aplicado
  if position('if not coalesce((select surge_enabled' in d) = 0 then
    raise exception 'Velo 48: trecho esperado não achado em apply_surge — conferir pg_get_functiondef e ajustar o patch';
  end if;
  d := replace(d, 'if not coalesce((select surge_enabled',
    'if new.dynamic_multiplier is not null then return new; end if; -- Velo 48: já tem dinâmica nova' || chr(10) ||
    '  if not coalesce((select surge_enabled');
  execute d;
end
$do$;

commit;

-- Conferência depois de aplicar (só leitura):
-- select public.dynamic_rules_multiplier();
-- select id, category, fare_cents, commission_cents, surge_cents,
--        dynamic_multiplier, dynamic_cents, dynamic_reasons, created_at
--   from public.rides order by created_at desc limit 5;
-- Esperado numa corrida nova fora de regra: dynamic_multiplier = 1.00,
-- dynamic_cents = 0, fare = base, comissão = 15% da base.
-- Com chuva ligada (+30%): multiplier 1.30, fare = round(base x 1.30),
-- comissão = 15% do total, surge_cents = dynamic_cents = adicional.
