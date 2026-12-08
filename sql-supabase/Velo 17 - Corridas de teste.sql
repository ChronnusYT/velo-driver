-- Velo 17 - Corridas de teste não contam
-- Pode rodar mais de uma vez. Nada é apagado.
--
-- 1) Toda corrida feita até agora (simulações do piloto) fica marcada como teste.
-- 2) Corridas de teste ficam fora do acerto semanal, da prévia da semana e dos níveis.
-- 3) A administração pode marcar ou desmarcar uma corrida como teste.

alter table public.rides add column if not exists is_test boolean not null default false;

-- marca as corridas existentes só na primeira vez que este SQL roda
do $$
begin
  if not exists (select 1 from public.rides where is_test) then
    update public.rides set is_test = true where created_at <= now();
  end if;
end $$;

-- as funções que somam corridas concluídas passam a ignorar as de teste
do $$
declare
  f record;
  d text;
begin
  for f in
    select p.oid from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proname in ('close_week', 'my_week_preview', 'driver_level', 'admin_driver_levels')
  loop
    d := pg_get_functiondef(f.oid);
    if position('is_test' in d) = 0 and position('status = ''completed''' in d) > 0 then
      d := replace(d, 'r.status = ''completed''', 'r.status = ''completed'' and not r.is_test');
      d := regexp_replace(d, '([^.])status = ''completed''', '\1status = ''completed'' and not is_test', 'g');
      execute d;
    end if;
  end loop;
end $$;

create or replace function public.admin_set_ride_test(p_ride_id uuid, p_test boolean)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  update public.rides set is_test = p_test where id = p_ride_id;
  if not found then raise exception 'Corrida não encontrada'; end if;
end;
$$;
revoke execute on function public.admin_set_ride_test(uuid, boolean) from public, anon;
grant execute on function public.admin_set_ride_test(uuid, boolean) to authenticated;
