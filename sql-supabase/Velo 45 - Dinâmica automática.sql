-- Velo 45 - Dinâmica automática (regras por multiplicador)
-- Pode rodar mais de uma vez. Não apaga nada e não muda a dinâmica por
-- quadra do Velo 14 (valor fixo em R$), que continua existindo.
--
-- Regras que somam e multiplicam o valor da corrida:
--   horário de pico (automático)  +20%
--   chuva (equipe liga no painel) +30%
--   feriado/festa (equipe liga)   +25%
--   evento (equipe liga)          +40%
--   poucos motoristas (automático)+15% a +50% conforme pedidos livres
-- Teto total 1,8x. A dinâmica nunca baixa o preço (mínimo 1,0x).
-- O motorista recebe 85% do valor já com a dinâmica (comissão de 15%
-- sobre o total) — isso é aplicado onde o preço é fechado (app/servidor
-- de estimativa e pedido), usando public.dynamic_multiplier().
--
-- Chuva/feriado/evento são interruptores da equipe no painel: sem custo
-- de serviço de clima/calendário e sem depender de terceiro.

create table if not exists public.dynamic_settings (
  id             integer primary key default 1 check (id = 1),
  enabled        boolean not null default true,
  peak_on        boolean not null default true,
  peak_pct       numeric(5,1) not null default 20 check (peak_pct between 0 and 100),
  peak_windows   text not null default '06:30-09:00,17:00-20:00',
  rain_now       boolean not null default false,
  rain_pct       numeric(5,1) not null default 30 check (rain_pct between 0 and 100),
  holiday_now    boolean not null default false,
  holiday_pct    numeric(5,1) not null default 25 check (holiday_pct between 0 and 100),
  event_now      boolean not null default false,
  event_pct      numeric(5,1) not null default 40 check (event_pct between 0 and 150),
  supply_on      boolean not null default true,
  supply_min_pct numeric(5,1) not null default 15 check (supply_min_pct between 0 and 100),
  supply_max_pct numeric(5,1) not null default 50 check (supply_max_pct between 0 and 150),
  cap            numeric(3,1) not null default 1.8 check (cap between 1.0 and 3.0),
  updated_at     timestamptz not null default now()
);
insert into public.dynamic_settings (id) values (1) on conflict do nothing;
alter table public.dynamic_settings enable row level security;
revoke all on public.dynamic_settings from anon, authenticated;

-- Quantos motoristas livres e quantos pedidos aguardando agora.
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
create or replace function public.dynamic_multiplier(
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
