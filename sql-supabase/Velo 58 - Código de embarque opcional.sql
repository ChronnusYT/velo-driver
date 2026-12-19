-- Velo 58 - Código de embarque opcional (19/12/2026)
--
-- O que muda:
--   * Nova chave no painel (Segurança > Código de embarque): liga ou
--     desliga a exigência do código de 4 dígitos para iniciar a viagem.
--     Começa DESLIGADA (decisão do Riccardo).
--   * O código continua sendo gerado em toda corrida, porque o
--     atendimento usa ele para achar a corrida. Só deixa de ser exigido.
--   * Cada corrida guarda se o código era exigido no momento do pedido
--     (rides.code_required). Mudar a chave vale para os próximos pedidos.
--   * Corridas já em andamento quando este script rodar continuam
--     exigindo o código (nada muda no meio de uma viagem).
--   * Sem código exigido, o motorista inicia a viagem pela nova função
--     start_ride_no_code. Com código exigido, segue igual (start_ride_with_code).
--
-- Seguro rodar mais de uma vez. Não apaga nada.

begin;

-- ==================================================================
-- Query 1: chave no painel (fare_settings) — começa desligada
-- ==================================================================
alter table public.fare_settings
  add column if not exists require_ride_code boolean not null default false;

-- ==================================================================
-- Query 2: cada corrida guarda se o código era exigido
--   default true só para marcar as corridas que já existem (eram
--   todas com código obrigatório); logo depois o padrão vira false
--   e o gatilho da Query 3 decide pelos novos pedidos.
-- ==================================================================
alter table public.rides
  add column if not exists code_required boolean not null default true;
alter table public.rides
  alter column code_required set default false;

-- ==================================================================
-- Query 3: novo pedido copia a regra atual do painel
-- ==================================================================
create or replace function public.set_ride_code_required()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  new.code_required := coalesce(
    (select f.require_ride_code from public.fare_settings f where f.id = 1),
    false);
  return new;
end;
$$;

drop trigger if exists rides_code_required on public.rides;
create trigger rides_code_required
before insert on public.rides
for each row execute function public.set_ride_code_required();

revoke execute on function public.set_ride_code_required() from public, anon, authenticated;

-- ==================================================================
-- Query 4: iniciar a viagem sem código (só quando a corrida não exige)
-- ==================================================================
create or replace function public.start_ride_no_code(p_ride_id uuid)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.driver_id is distinct from v_uid then
    raise exception 'Sem permissão para esta corrida';
  end if;
  if r.status <> 'arriving' then
    raise exception 'A corrida não está aguardando embarque';
  end if;
  if r.code_required then
    raise exception 'CODIGO_EXIGIDO: Esta corrida exige o código de embarque.';
  end if;
  update public.rides
     set status = 'in_progress', started_at = now()
   where id = p_ride_id
   returning * into r;
  return r;
end;
$$;

revoke execute on function public.start_ride_no_code(uuid) from public, anon;
grant execute on function public.start_ride_no_code(uuid) to authenticated;

-- ==================================================================
-- Query 5: painel liga/desliga a exigência (só administrador)
-- ==================================================================
create or replace function public.admin_set_ride_code(p_on boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.fare_settings
     set require_ride_code = coalesce(p_on, false)
   where id = 1;
end;
$$;

revoke execute on function public.admin_set_ride_code(boolean) from public, anon;
grant execute on function public.admin_set_ride_code(boolean) to authenticated;

commit;

-- ==================================================================
-- Query 6 (conferência, só leitura): regra atual e últimas corridas
-- ==================================================================
-- select require_ride_code from public.fare_settings where id = 1;
-- select id, status, code_required, verification_code, created_at
--   from public.rides order by created_at desc limit 10;
