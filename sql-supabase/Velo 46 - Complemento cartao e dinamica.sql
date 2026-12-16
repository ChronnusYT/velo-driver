-- Velo 46 - Complemento: leitura do cartao e funcoes admin da dinamica
-- O painel nao lia drivers.pref_accept_card (coluna existe, falta
-- permissao de leitura) e as funcoes admin da dinamica nao entraram
-- na aplicacao do Velo 45. Idempotente.

alter table public.drivers add column if not exists pref_accept_card boolean not null default false;
grant select (pref_accept_card) on public.drivers to authenticated;

create or replace function public.dynamic_supply()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'drivers_free', (select count(*)::int from public.drivers d
                      where d.status = 'approved' and d.is_online
                        and not exists (select 1 from public.rides r
                                         where r.driver_id = d.id
                                           and r.status in ('accepted','arriving','in_progress'))),
    'rides_waiting', (select count(*)::int from public.rides r
                       where r.status = 'requested'
                         and r.created_at > now() - interval '15 minutes')
  );
$$;

-- Multiplicador vigente + motivos. p_lat/p_lng reservados para regra por
-- área no futuro; hoje as regras valem para a cidade do piloto.
create or replace function public.admin_dynamic_overview()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare s public.dynamic_settings; d jsonb;
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  select * into s from public.dynamic_settings where id = 1;
  d := public.dynamic_multiplier();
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

create or replace function public.admin_save_dynamic(p jsonb)
returns jsonb
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.dynamic_settings set
    enabled        = coalesce((p->>'enabled')::boolean, enabled),
    peak_on        = coalesce((p->>'peak_on')::boolean, peak_on),
    peak_pct       = coalesce((p->>'peak_pct')::numeric, peak_pct),
    peak_windows   = coalesce(nullif(p->>'peak_windows', ''), peak_windows),
    rain_now       = coalesce((p->>'rain_now')::boolean, rain_now),
    rain_pct       = coalesce((p->>'rain_pct')::numeric, rain_pct),
    holiday_now    = coalesce((p->>'holiday_now')::boolean, holiday_now),
    holiday_pct    = coalesce((p->>'holiday_pct')::numeric, holiday_pct),
    event_now      = coalesce((p->>'event_now')::boolean, event_now),
    event_pct      = coalesce((p->>'event_pct')::numeric, event_pct),
    supply_on      = coalesce((p->>'supply_on')::boolean, supply_on),
    supply_min_pct = coalesce((p->>'supply_min_pct')::numeric, supply_min_pct),
    supply_max_pct = coalesce((p->>'supply_max_pct')::numeric, supply_max_pct),
    cap            = coalesce((p->>'cap')::numeric, cap),
    updated_at     = now()
  where id = 1;
  return public.admin_dynamic_overview();
end;
$$;

revoke all on function public.dynamic_supply() from public, anon, authenticated;
revoke all on function public.admin_dynamic_overview() from public, anon;
revoke all on function public.admin_save_dynamic(jsonb) from public, anon;
grant execute on function public.dynamic_multiplier(double precision, double precision) to authenticated;
grant execute on function public.admin_dynamic_overview() to authenticated;
grant execute on function public.admin_save_dynamic(jsonb) to authenticated;

-- Conferência rápida (leitura):
-- select public.dynamic_multiplier();
