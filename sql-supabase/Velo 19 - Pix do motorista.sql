-- Velo 19 - Pix direto para o motorista (sem empresa de pagamento, sem custo)
-- Pode rodar mais de uma vez.
--
-- O motorista cadastra a chave Pix dele. Na corrida em Pix, o passageiro recebe no app
-- um código "Pix copia e cola" com o valor da corrida e paga no app do banco.
-- A chave só aparece para o passageiro da corrida em andamento, e só se a corrida for em Pix.
-- "Não pagou" passa a valer também para Pix (antes só dinheiro).

alter table public.drivers add column if not exists pix_key_type text
  check (pix_key_type in ('cpf', 'celular', 'email', 'aleatoria'));
alter table public.drivers add column if not exists pix_key text;
alter table public.drivers add column if not exists pix_name text;
-- (a leitura da tabela drivers é por coluna: estas três NÃO ficam visíveis para ninguém)

create or replace function public.set_pix_key(p_type text, p_key text, p_name text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_key text := trim(coalesce(p_key, ''));
  v_name text := trim(coalesce(p_name, ''));
begin
  if not exists (select 1 from public.drivers where id = auth.uid()) then
    raise exception 'Conta não é de motorista';
  end if;
  if p_type = 'cpf' then
    v_key := regexp_replace(v_key, '\D', '', 'g');
    if length(v_key) <> 11 then raise exception 'CPF deve ter 11 números'; end if;
  elsif p_type = 'celular' then
    v_key := regexp_replace(v_key, '\D', '', 'g');
    if left(v_key, 2) = '55' and length(v_key) in (12, 13) then v_key := substr(v_key, 3); end if;
    if length(v_key) not in (10, 11) then raise exception 'Celular com DDD, ex.: 84999990000'; end if;
    v_key := '+55' || v_key;
  elsif p_type = 'email' then
    v_key := lower(v_key);
    if v_key !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then raise exception 'E-mail inválido'; end if;
  elsif p_type = 'aleatoria' then
    v_key := lower(v_key);
    if v_key !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
      raise exception 'Chave aleatória inválida (copie do app do seu banco)';
    end if;
  else
    raise exception 'Tipo de chave inválido';
  end if;
  if length(v_name) < 3 then raise exception 'Informe o nome do titular da conta'; end if;

  update public.drivers
     set pix_key_type = p_type, pix_key = left(v_key, 77), pix_name = left(v_name, 60)
   where id = auth.uid();
end;
$$;

create or replace function public.my_pix_key()
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object('type', d.pix_key_type, 'key', d.pix_key, 'name', d.pix_name)
    from public.drivers d where d.id = auth.uid();
$$;

revoke execute on function public.set_pix_key(text, text, text) from public, anon;
revoke execute on function public.my_pix_key() from public, anon;
grant execute on function public.set_pix_key(text, text, text) to authenticated;
grant execute on function public.my_pix_key() to authenticated;

-- corrida ativa: o passageiro recebe a chave Pix do motorista só se a corrida for em Pix
create or replace function public.get_active_ride()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v jsonb;
begin
  select * into r from public.rides
   where (passenger_id = v_uid or driver_id = v_uid)
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
   order by created_at desc limit 1;
  if not found then return null; end if;

  v := to_jsonb(r);
  if r.driver_id is not null then
    v := v || jsonb_build_object('driver', (
      select jsonb_build_object(
        'name', p.full_name, 'phone', p.phone,
        'lat', d.lat, 'lng', d.lng, 'rating', d.rating_avg,
        'vehicle', (select jsonb_build_object('plate', ve.plate, 'model', ve.model, 'color', ve.color)
                      from public.vehicles ve where ve.driver_id = d.id),
        'pix', case when r.payment_method = 'pix' and d.pix_key is not null
                    then jsonb_build_object('type', d.pix_key_type, 'key', d.pix_key, 'name', d.pix_name)
               end)
      from public.drivers d join public.profiles p on p.id = d.id
      where d.id = r.driver_id));
  end if;
  v := v || jsonb_build_object('passenger', (
    select jsonb_build_object('name', p.full_name, 'phone', p.phone,
                              'rating', p.rating_avg, 'rating_count', p.rating_count)
      from public.profiles p where p.id = r.passenger_id));
  return v;
end;
$$;

-- "Não pagou" também para corrida em Pix
do $$
declare
  d text;
begin
  if to_regprocedure('public.report_unpaid(uuid)') is null then return; end if;
  d := pg_get_functiondef('public.report_unpaid(uuid)'::regprocedure);
  if position('''pix''' in d) = 0 then
    d := replace(d, 'if r.payment_method <> ''cash'' then raise exception ''Esta corrida não foi em dinheiro''; end if;',
                    'if r.payment_method not in (''cash'', ''pix'') then raise exception ''Esta corrida não foi em dinheiro nem Pix''; end if;');
    d := replace(d, '''Corrida em dinheiro não paga ao motorista''', '''Corrida não paga ao motorista''');
    execute d;
  end if;
end $$;
