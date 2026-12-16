-- Velo 49 - Correção pedido de corrida (campo enabled)
-- Pode rodar mais de uma vez. Não apaga nada. Rodar ANTES de testar o
-- pedido de corrida; compatível com o Velo 48 (não mexe em
-- request_ride_v3 nem em apply_surge, então pode rodar antes ou depois).
--
-- Causa do erro "record s has no field enabled" ao pedir corrida
-- (estimativa funcionava, pedido falhava, 16/12/2026 17:18):
-- a tabela public.dynamic_settings JÁ EXISTIA no banco com outro
-- formato (sem a coluna enabled) quando o Velo 45 rodou, então o
-- "create table if not exists" não criou nada e a função
-- public.dynamic_multiplier() do Velo 45 passou a ler uma tabela sem
-- os campos que ela espera (s.enabled, s.peak_on, ...). Qualquer
-- caminho do pedido que chama dynamic_multiplier() quebra.
-- A dinâmica nova de verdade é a do Velo 47
-- (dynamic_rules_settings / dynamic_rules_multiplier), que o painel
-- usa e que o Velo 48 liga no preço.
--
-- Correção: dynamic_multiplier() vira uma ponte segura para
-- dynamic_rules_multiplier() (mesmo retorno jsonb da dinâmica nova).
-- Se a função nova não existir ou der qualquer erro, devolve
-- multiplicador 1.0 (sem dinâmica) em vez de quebrar o pedido.
-- A versão antiga retornava outro tipo, por isso o DROP abaixo
-- (derruba só a função quebrada, nenhum dado é apagado).

drop function if exists public.dynamic_multiplier(double precision, double precision);

create function public.dynamic_multiplier(
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v jsonb;
begin
  if to_regprocedure('public.dynamic_rules_multiplier(double precision,double precision)') is not null then
    execute 'select public.dynamic_rules_multiplier($1, $2)' into v using p_lat, p_lng;
    if v is not null and (v->>'multiplier') is not null then
      return v;
    end if;
  end if;
  return jsonb_build_object('multiplier', 1.0, 'pct', 0, 'reasons', '[]'::jsonb,
                            'supply_pct_now', 0, 'drivers_free', null, 'rides_waiting', null);
exception when others then
  -- dinâmica nunca pode impedir um pedido de corrida
  return jsonb_build_object('multiplier', 1.0, 'pct', 0, 'reasons', '[]'::jsonb,
                            'supply_pct_now', 0, 'drivers_free', null, 'rides_waiting', null);
end;
$$;

revoke all on function public.dynamic_multiplier(double precision, double precision) from public, anon;
grant execute on function public.dynamic_multiplier(double precision, double precision) to authenticated;

-- Conferência depois de aplicar (só leitura):
-- select public.dynamic_multiplier();            -- não pode dar erro
-- select public.dynamic_rules_multiplier();      -- multiplicador do painel
-- select column_name from information_schema.columns
--  where table_schema = 'public' and table_name = 'dynamic_settings';
-- -- ^ mostra o formato antigo da tabela (a causa do erro)
-- select proname from pg_proc
--  where pronamespace = 'public'::regnamespace and prosrc like '%s.enabled%';
-- -- ^ nenhuma função do caminho do pedido deve restar com s.enabled
