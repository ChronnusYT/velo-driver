-- Velo 43 - PF ou MEI escolhido no cadastro do motorista (Pacote 44)
-- Pode rodar mais de uma vez. Só acrescenta: não apaga dados existentes.
--
-- A escolha Pessoa Física x MEI já existia no cadastro (Velo 37), mas vinha
-- pré-marcada como PF e o banco não sabia quem escolheu de verdade e quem
-- só caiu no padrão. Este SQL marca QUANDO a escolha foi feita:
-- - cadastro novo (Pacote 44): a escolha é obrigatória e já nasce marcada;
-- - motorista MEI antigo: já escolheu (tem CNPJ) — marcado na migração;
-- - motorista PF antigo sem marca: o app pede para confirmar uma vez
--   (confirmar PF ou trocar para MEI no Perfil, com a mesma validação).
-- Troca posterior continua possível no Perfil, sempre com validação de
-- CNPJ para MEI, e atualiza a marca. O painel já mostra PF/MEI na ficha.

alter table public.drivers add column if not exists person_type_chosen_at timestamptz;

-- quem já é MEI escolheu de verdade (informou CNPJ válido no cadastro/Perfil)
update public.drivers
   set person_type_chosen_at = coalesce(person_type_chosen_at, created_at)
 where person_type = 'mei' and cnpj is not null and person_type_chosen_at is null;

-- mesma validação do Velo 37 + marca da escolha
create or replace function public.set_driver_business(p_type text, p_cnpj text default null, p_name text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare v_cnpj text := regexp_replace(coalesce(p_cnpj, ''), '\D', '', 'g');
begin
  if not exists (select 1 from public.drivers where id = auth.uid()) then raise exception 'Apenas motoristas'; end if;
  if p_type not in ('pf', 'mei') then raise exception 'Escolha Pessoa Física ou MEI'; end if;
  if p_type = 'mei' then
    if not public.valid_cnpj(v_cnpj) then raise exception 'CNPJ inválido. Confira os 14 números.'; end if;
    if coalesce(trim(p_name), '') = '' then raise exception 'Informe o nome da empresa (razão social do MEI)'; end if;
  end if;
  update public.drivers
     set person_type = p_type,
         cnpj = case when p_type = 'mei' then v_cnpj end,
         business_name = case when p_type = 'mei' then left(trim(p_name), 120) end,
         person_type_chosen_at = now()
   where id = auth.uid();
end;
$$;

-- app pergunta se a escolha já foi feita (chosen=false => pedir confirmação)
create or replace function public.my_driver_business()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
           'person_type', d.person_type,
           'cnpj', d.cnpj,
           'business_name', d.business_name,
           'chosen', d.person_type_chosen_at is not null)
    from public.drivers d where d.id = auth.uid();
$$;

-- painel: aprovação enxerga o tipo escolhido e se já foi confirmado
-- (drop porque a lista de colunas retornadas ganhou "chosen")
drop function if exists public.admin_driver_business();
create function public.admin_driver_business()
returns table (driver_id uuid, person_type text, cnpj text, business_name text, chosen boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not public.is_admin() then raise exception 'Apenas administradores'; end if;
  return query
    select d.id, d.person_type, d.cnpj, d.business_name,
           d.person_type_chosen_at is not null
      from public.drivers d;
end;
$$;
