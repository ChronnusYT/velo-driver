-- Velo 57 - Correção corrida ativa e lista de corridas do motorista
-- Pode rodar mais de uma vez. Não apaga dados.
--
-- Achado na simulação de corrida de 16/12 (22h):
-- 1) get_active_ride foi trocada no banco (fora do repositório) por uma
--    versão curta que procura o status 'driver_arriving', que não existe,
--    e engole o erro devolvendo "nenhuma corrida" para TODO mundo.
--    Efeito: passageiro e motorista não veem a corrida em andamento
--    (nem código de embarque, nem dados do motorista) e o motorista com
--    corrida "a caminho" fica travado: não vê a corrida e não aceita outra
--    ("Você já tem uma corrida em andamento").
--    Correção: volta a versão completa (Velo 44) + expiração do Velo 53.
-- 2) list_open_rides_v2 (base das v3 a v6) ficou com
--    "r.coalesce(requested_at, created_at)" depois do Velo 53, o que dá
--    erro "created_at is ambiguous". Efeito: o motorista não recebe
--    nenhuma corrida na lista nem no radar.
--    Correção: troca por "coalesce(r.requested_at, r.created_at)".

begin;

create or replace function public.get_active_ride()
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v jsonb;
  v_is_passenger boolean;
begin
  -- Velo 53: expira o pedido velho (sem motorista) do proprio usuario
  perform public.expire_stale_rides(v_uid);
  select * into r from public.rides
   where (passenger_id = v_uid or driver_id = v_uid)
     and status in ('requested', 'accepted', 'arriving', 'in_progress')
   order by created_at desc limit 1;
  if not found then return null; end if;
  v_is_passenger := (r.passenger_id = v_uid);

  -- o código, as tentativas, os aparelhos e o Coin retido nunca saem
  -- daqui para a outra ponta (A10: device_id vazado permitia forjar
  -- "mesmo aparelho" registrando o ID do outro)
  v := to_jsonb(r) - 'verification_code' - 'code_attempts' - 'code_last_attempt_at'
       - 'passenger_device_id' - 'driver_device_id' - 'coin_held_cents';
  if v_is_passenger and r.status in ('accepted', 'arriving') then
    v := v || jsonb_build_object('verification_code', r.verification_code);
  end if;

  if r.driver_id is not null then
    v := v || jsonb_build_object('driver', (
      select jsonb_build_object(
        'name', p.full_name,
        'phone', case when v_is_passenger then public.mask_phone(p.phone) else p.phone end,
        'phone_masked', v_is_passenger,
        'photo_path', p.photo_path,
        'lat', d.lat, 'lng', d.lng, 'rating', d.rating_avg,
        'rating_count', d.rating_count,
        'rides', (select count(*)::int from public.rides x
                   where x.driver_id = d.id and x.status = 'completed' and not x.is_test),
        'since', d.created_at,
        'vehicle', (select jsonb_build_object('plate', ve.plate, 'model', ve.model, 'color', ve.color, 'year', ve.year)
                      from public.vehicles ve where ve.driver_id = d.id),
        'pix', case when r.payment_method = 'pix' and d.pix_key is not null
                    then jsonb_build_object('type', d.pix_key_type, 'key', d.pix_key, 'name', d.pix_name)
               end)
      from public.drivers d join public.profiles p on p.id = d.id
      where d.id = r.driver_id));
  end if;
  v := v || jsonb_build_object('passenger', (
    select jsonb_build_object('name', p.full_name, 'phone', p.phone, 'photo_path', p.photo_path,
                              'rating', p.rating_avg, 'rating_count', p.rating_count)
      from public.profiles p where p.id = r.passenger_id));
  return v;
end;
$$;
revoke execute on function public.get_active_ride() from public, anon;
grant execute on function public.get_active_ride() to authenticated;

do $do$
declare d text;
begin
  if to_regprocedure('public.list_open_rides_v2()') is not null then
    d := pg_get_functiondef('public.list_open_rides_v2()'::regprocedure);
    if position('r.coalesce(requested_at, created_at)' in d) > 0 then
      d := replace(d, 'r.coalesce(requested_at, created_at)', 'coalesce(r.requested_at, r.created_at)');
      execute d;
    end if;
  end if;
end
$do$;

commit;

-- Conferência (só leitura):
-- select (position('''arriving''' in prosrc) > 0) as corrida_ativa_ok from pg_proc where proname = 'get_active_ride';
-- select (position('r.coalesce' in prosrc) = 0) as lista_ok from pg_proc where proname = 'list_open_rides_v2';
