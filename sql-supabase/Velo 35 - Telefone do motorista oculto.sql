-- Velo 35 - Telefone do motorista oculto
-- Pode rodar mais de uma vez.
--
-- A passageira não recebe mais o telefone real do motorista: o app mostra o
-- número mascarado e o contato é pelo chat da corrida. A chave Pix em celular
-- continua chegando para o pagamento, mas o app não a exibe mais em texto
-- (a tela de pagamento mostra a chave mascarada).
--
-- Também controla quem vê o código de verificação (Velo 32): só a passageira,
-- só com a corrida aceita ou aguardando embarque. O motorista nunca recebe o
-- código pelo get_active_ride — ele pede o código à passageira.
--
-- Ordem: rodar depois do Velo 32 (usa a coluna verification_code).

create or replace function public.mask_phone(p_phone text)
returns text
language plpgsql immutable set search_path = ''
as $$
declare
  d text := regexp_replace(coalesce(p_phone, ''), '\D', '', 'g');
begin
  if p_phone is null then return null; end if;
  -- descarta o +55 no início, se vier com código do país
  if left(d, 2) = '55' and length(d) in (12, 13) then d := substr(d, 3); end if;
  if length(d) < 10 then return 'Oculto'; end if;
  return '(' || substr(d, 1, 2) || ') ' || substr(d, 3, 1) || '****-**' || right(d, 2);
end;
$$;

revoke execute on function public.mask_phone(text) from public, anon;
grant execute on function public.mask_phone(text) to authenticated;

-- Substitui o get_active_ride do Velo 19, mantendo o retorno igual, com duas
-- mudanças: telefone do motorista mascarado para a passageira, e código de
-- verificação exposto só para a passageira (aceita ou aguardando embarque).
create or replace function public.get_active_ride()
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v jsonb;
  v_is_passenger boolean;
begin
  select * into r from public.rides
   where (passenger_id = v_uid or driver_id = v_uid)
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
   order by created_at desc limit 1;
  if not found then return null; end if;
  v_is_passenger := (r.passenger_id = v_uid);

  -- o código e as tentativas nunca saem daqui para o motorista
  v := to_jsonb(r) - 'verification_code' - 'code_attempts' - 'code_last_attempt_at';
  if v_is_passenger and r.status in ('accepted', 'arriving') then
    v := v || jsonb_build_object('verification_code', r.verification_code);
  end if;

  if r.driver_id is not null then
    v := v || jsonb_build_object('driver', (
      select jsonb_build_object(
        'name', p.full_name,
        'phone', case when v_is_passenger then public.mask_phone(p.phone) else p.phone end,
        'phone_masked', v_is_passenger,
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

-- Conferência (só leitura): o mascaramento, sem expor nenhum telefone real.
-- select public.mask_phone('(84) 99999-0000');
