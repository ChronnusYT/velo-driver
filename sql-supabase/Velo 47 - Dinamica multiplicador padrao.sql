-- Velo 47 - Dinamica: multiplicador das regras (nome novo)
-- Ja existia dynamic_multiplier antigo com outro retorno; o novo
-- chama dynamic_rules_multiplier para nao quebrar nada.

create or replace function public.dynamic_rules_multiplier(
  p_lat double precision default null,
  p_lng double precision default null
)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  s public.dynamic_settings;
  v_pct numeric := 0;
  v_reasons text[] := '{}';
  v_now timestamptz := now() at time zone 'America/Fortaleza';
  v_mins integer := extract(hour from v_now)::int * 60 + extract(minute from v_now)::int;
  v_dow integer := extract(dow from v_now)::int; -- 0=domingo
  w text; m text[];
  v_supply jsonb; v_free integer; v_wait integer; v_supply_pct numeric := 0;
  v_mult numeric;
begin
  select * into s from public.dynamic_settings where id = 1;
  if not found or not s.enabled then
    return jsonb_build_object('multiplier', 1.0, 'pct', 0, 'reasons', '[]'::jsonb,
                              'supply_pct_now', 0, 'drivers_free', null, 'rides_waiting', null);
  end if;

  if s.peak_on and v_dow between 1 and 5 then
    foreach w in array string_to_array(s.peak_windows, ',') loop
      m := regexp_match(trim(w), '^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$');
      if m is not null and v_mins between (m[1]::int * 60 + m[2]::int) and (m[3]::int * 60 + m[4]::int) then
        v_pct := v_pct + s.peak_pct;
        v_reasons := v_reasons || ('pico +' || s.peak_pct::int || '%');
        exit;
      end if;
    end loop;
  end if;
  if s.rain_now then
    v_pct := v_pct + s.rain_pct;
    v_reasons := v_reasons || ('chuva +' || s.rain_pct::int || '%');
  end if;
  if s.holiday_now then
    v_pct := v_pct + s.holiday_pct;
    v_reasons := v_reasons || ('feriado/festa +' || s.holiday_pct::int || '%');
  end if;
  if s.event_now then
    v_pct := v_pct + s.event_pct;
    v_reasons := v_reasons || ('evento +' || s.event_pct::int || '%');
  end if;

  v_supply := public.dynamic_supply();
  v_free := (v_supply->>'drivers_free')::int;
  v_wait := (v_supply->>'rides_waiting')::int;
  if s.supply_on and v_wait > 0 then
    -- pedidos aguardando por motorista livre: 0,5 -> mínimo; 2+ -> máximo
    v_supply_pct := least(s.supply_max_pct,
                      greatest(s.supply_min_pct,
                        s.supply_min_pct + (s.supply_max_pct - s.supply_min_pct)
                          * least(1, greatest(0, (v_wait::numeric / greatest(v_free, 1) - 0.5) / 1.5))));
    v_supply_pct := round(v_supply_pct);
    v_pct := v_pct + v_supply_pct;
    v_reasons := v_reasons || ('poucos motoristas +' || v_supply_pct::int || '%');
  end if;

  v_mult := least(s.cap, greatest(1.0, 1 + v_pct / 100.0));
  return jsonb_build_object(
    'multiplier', round(v_mult, 2),
    'pct', round((v_mult - 1) * 100),
    'reasons', to_jsonb(v_reasons),
    'supply_pct_now', v_supply_pct::int,
    'drivers_free', v_free,
    'rides_waiting', v_wait
  );
end;
$$;

create or replace function public.admin_dynamic_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare s public.dynamic_settings; d jsonb;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  select * into s from public.dynamic_settings where id = 1;
  d := public.dynamic_rules_multiplier();
  return jsonb_build_object(
    'settings', to_jsonb(s) - 'id' - 'updated_at',
    'multiplier', d->'multiplier',
    'reasons', d->'reasons',
    'supply_pct_now', d->'supply_pct_now',
    'drivers_free', d->'drivers_free',
    'rides_waiting', d->'rides_waiting'
  );
end;
$$;

revoke all on function public.admin_dynamic_overview() from public, anon;
grant execute on function public.dynamic_rules_multiplier(double precision, double precision) to authenticated;
grant execute on function public.admin_dynamic_overview() to authenticated;
