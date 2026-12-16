-- Velo 50 - Liberar outras cidades (matching por distância)
-- Pode rodar mais de uma vez. Não apaga nada. Rodar DEPOIS do Velo 49
-- e antes (ou junto) da publicação do Pacote 47.
--
-- A VELO não tem lista de cidades nem geofence: estimativa, pedido,
-- ofertas (list_open_rides) e aviso push já casam passageiro e
-- motorista por DISTÂNCIA, usando fare_settings.search_radius_km
-- (15 km). Corrida local em Mossoró, Fortaleza ou qualquer cidade já
-- funciona se houver motorista aprovado online por perto.
--
-- O que este SQL corrige (inconsistências que seguravam outras
-- cidades na prática):
-- 1) nearby_drivers (carros no mapa do passageiro) tinha raio fixo de
--    5 km: motorista a 8 km recebia a chamada, mas não aparecia no
--    mapa. Agora usa o mesmo search_radius_km do matching.
-- 2) card_drivers_nearby (aviso de maquininha) idem: 5 km fixos
--    viravam "sem motorista com maquininha" mesmo havendo um a 8 km.
-- 3) A oferta/demanda da dinâmica ("poucos motoristas") contava o
--    Brasil inteiro: motorista livre em Natal segurava o preço em
--    Fortaleza e pedido aguardando em Mossoró subia o preço em Natal.
--    Agora, com a origem da corrida (p_lat/p_lng, que o Velo 48 já
--    passa), conta só motoristas livres e pedidos aguardando dentro
--    do mesmo raio de busca. Sem origem (prévia do painel), mantém a
--    contagem geral de hoje.
--
-- Não muda: teto de viagem de 150 km (corrida local não é afetada;
-- intermunicipal longo, ex. Mossoró-Fortaleza, é decisão separada),
-- regras manuais da dinâmica (chuva/feriado/evento seguem valendo
-- para todas as cidades até existir regra por cidade) e o valor do
-- search_radius_km (continua o que estiver no painel, hoje 15 km).

begin;

-- trava: sem fare_settings.search_radius_km não há o que unificar
do $do$
begin
  if not exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'fare_settings'
                    and column_name = 'search_radius_km') then
    raise exception 'Velo 50: fare_settings.search_radius_km não encontrada — conferir o banco vivo';
  end if;
end
$do$;

-- 1) Carros livres por perto (mapa do passageiro): mesmo raio do matching
create or replace function public.nearby_drivers(p_lat double precision, p_lng double precision)
returns table (lat double precision, lng double precision, category text)
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_radius numeric;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  select coalesce(fs.search_radius_km, 15) into v_radius
    from public.fare_settings fs where fs.id = 1;
  v_radius := coalesce(v_radius, 15);
  return query
  select round(d.lat::numeric, 4)::double precision,
         round(d.lng::numeric, 4)::double precision,
         case when 'premium' = any (d.categories) then 'premium'
              when 'carro' = any (d.categories) then 'carro'
              else d.categories[1] end
    from public.drivers d
   where d.status = 'approved' and d.is_online and d.lat is not null
     and d.id <> auth.uid()
     and d.location_updated_at > now() - interval '5 minutes'
     and public.haversine_km(d.lat, d.lng, p_lat, p_lng) <= v_radius
     and not exists (select 1 from public.rides r
                      where r.driver_id = d.id and r.status in ('accepted', 'arriving', 'in_progress'))
   order by public.haversine_km(d.lat, d.lng, p_lat, p_lng)
   limit 20;
end;
$$;

-- 2) Há motorista com maquininha por perto? Mesmo raio do matching
create or replace function public.card_drivers_nearby(p_lat double precision, p_lng double precision)
returns integer
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_radius numeric;
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'Coordenadas inválidas';
  end if;
  select coalesce(fs.search_radius_km, 15) into v_radius
    from public.fare_settings fs where fs.id = 1;
  v_radius := coalesce(v_radius, 15);
  return (
    select count(*)::int
      from public.drivers d
     where d.status = 'approved' and d.is_online and d.pref_accept_card and d.lat is not null
       and d.id <> auth.uid()
       and d.location_updated_at > now() - interval '5 minutes'
       and public.haversine_km(d.lat, d.lng, p_lat, p_lng) <= v_radius
       and not exists (select 1 from public.rides r
                        where r.driver_id = d.id and r.status in ('accepted', 'arriving', 'in_progress')));
end;
$$;

-- 3) Oferta/demanda da dinâmica por região da origem.
--    Sem origem (null): contagem geral, igual à de hoje (prévia do painel).
create or replace function public.dynamic_rules_supply(
  p_lat double precision,
  p_lng double precision
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_radius numeric;
begin
  if p_lat is null or p_lng is null then
    return public.dynamic_rules_supply();
  end if;
  select coalesce(fs.search_radius_km, 15) into v_radius
    from public.fare_settings fs where fs.id = 1;
  v_radius := coalesce(v_radius, 15);
  return jsonb_build_object(
    'drivers_free', (select count(*)::int from public.drivers d
                      where d.status = 'approved' and d.is_online and d.lat is not null
                        and d.location_updated_at > now() - interval '5 minutes'
                        and public.haversine_km(d.lat, d.lng, p_lat, p_lng) <= v_radius
                        and not exists (select 1 from public.rides r
                                         where r.driver_id = d.id
                                           and r.status in ('accepted','arriving','in_progress'))),
    'rides_waiting', (select count(*)::int from public.rides r
                       where r.status = 'requested'
                         and r.created_at > now() - interval '15 minutes'
                         and public.haversine_km(r.origin_lat, r.origin_lng, p_lat, p_lng) <= v_radius)
  );
end;
$$;
revoke all on function public.dynamic_rules_supply(double precision, double precision) from public, anon, authenticated;

-- multiplicador passa a pedir a oferta/demanda da região da origem
do $do$
declare d text;
begin
  if to_regprocedure('public.dynamic_rules_multiplier(double precision,double precision)') is null then
    raise exception 'Velo 50: dynamic_rules_multiplier não encontrada — conferir o banco vivo (Velo 47 aplicado?)';
  end if;
  d := pg_get_functiondef('public.dynamic_rules_multiplier(double precision,double precision)'::regprocedure);
  if position('dynamic_rules_supply(p_lat, p_lng)' in d) > 0 then return; end if;  -- já aplicado
  if position('v_supply := public.dynamic_rules_supply();' in d) = 0 then
    raise exception 'Velo 50: trecho esperado não achado em dynamic_rules_multiplier — conferir pg_get_functiondef e ajustar o patch';
  end if;
  d := replace(d, 'v_supply := public.dynamic_rules_supply();',
                  'v_supply := public.dynamic_rules_supply(p_lat, p_lng); -- Velo 50: oferta/demanda da região');
  execute d;
end
$do$;

commit;

-- Conferência depois de aplicar (só leitura):
-- select search_radius_km from public.fare_settings where id = 1;  -- hoje: 15
-- select public.dynamic_rules_multiplier();                        -- prévia geral (painel)
-- select public.dynamic_rules_multiplier(-3.7319, -38.5267);       -- Fortaleza: só oferta/demanda de lá
-- select public.dynamic_rules_multiplier(-5.1875, -37.3441);       -- Mossoró: só oferta/demanda de lá
-- Teste no celular: passageiro em Fortaleza estima e pede; motorista
-- aprovado online a até 15 km recebe a chamada e aparece no mapa;
-- sem motorista por perto, vale o estado "nenhum motorista" (Pacote 44).
