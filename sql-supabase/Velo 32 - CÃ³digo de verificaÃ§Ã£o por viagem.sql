-- Velo 32 - Código de verificação por viagem
-- Pode rodar mais de uma vez.
--
-- A passageira vê um código de 4 dígitos no app; o motorista só consegue
-- iniciar a corrida informando esse código. Sem o código, a corrida não sai
-- de "aguardando embarque" para "em viagem".
--
-- Ordem: rodar antes do Velo 35, que controla quem vê o código
-- (só a passageira, só com a corrida aceita ou aguardando embarque).

alter table public.rides add column if not exists verification_code text;
alter table public.rides add column if not exists verified_at timestamptz;
alter table public.rides add column if not exists code_attempts integer not null default 0;
alter table public.rides add column if not exists code_last_attempt_at timestamptz;

create or replace function public.gen_verification_code()
returns text
-- volátil de propósito: random() precisa gerar um código novo a cada chamada
language sql set search_path = ''
as $$
  select lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');
$$;

create or replace function public.set_verification_code()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.verification_code is null then
    new.verification_code := public.gen_verification_code();
  end if;
  return new;
end;
$$;

drop trigger if exists rides_verification_code on public.rides;
create trigger rides_verification_code
before insert on public.rides
for each row execute function public.set_verification_code();

-- Inicia a corrida com o código da passageira. Substitui o advance_ride
-- só na transição "aguardando embarque" -> "em viagem" (as outras
-- transições continuam pelo advance_ride normal).
create or replace function public.start_ride_with_code(p_ride_id uuid, p_code text)
returns public.rides
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_code text := regexp_replace(coalesce(p_code, ''), '\D', '', 'g');
  v_now timestamptz := now();
begin
  select * into r from public.rides where id = p_ride_id for update;
  if not found or r.driver_id is distinct from v_uid then
    raise exception 'Sem permissão para esta corrida';
  end if;
  if r.status <> 'arriving' then
    raise exception 'A corrida não está aguardando embarque';
  end if;
  if r.verification_code is null then
    raise exception 'Esta corrida não tem código de verificação';
  end if;
  if length(v_code) <> 4 then
    raise exception 'Informe o código de 4 dígitos';
  end if;
  -- 5 erros seguidos: pausa de 60 s antes de tentar de novo
  if r.code_attempts >= 5 and r.code_last_attempt_at is not null
     and v_now < r.code_last_attempt_at + interval '60 seconds' then
    raise exception 'CODIGO_PAUSA: Muitas tentativas. Confira o código com a passageira e tente de novo em 1 minuto.';
  end if;
  if v_code <> r.verification_code then
    update public.rides
       set code_attempts = case
                             when r.code_last_attempt_at is null
                               or v_now >= r.code_last_attempt_at + interval '60 seconds'
                             then 1 else r.code_attempts + 1 end,
           code_last_attempt_at = v_now
     where id = p_ride_id;
    raise exception 'CODIGO_INVALIDO: Código incorreto. Confira com a passageira.';
  end if;
  update public.rides
     set status = 'in_progress', started_at = v_now, verified_at = v_now,
         code_attempts = 0
   where id = p_ride_id
   returning * into r;
  return r;
end;
$$;

revoke execute on function public.start_ride_with_code(uuid, text) from public, anon;
grant execute on function public.start_ride_with_code(uuid, text) to authenticated;

-- Conferência (só leitura): mostra o código da corrida ativa mais recente.
-- select id, status, verification_code, verified_at, code_attempts
--   from public.rides order by created_at desc limit 5;
