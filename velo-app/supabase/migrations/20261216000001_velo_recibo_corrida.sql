-- Velo 52 - Recibo detalhado da corrida (Minhas corridas)
-- Pode rodar mais de uma vez. Só cria uma função de leitura: não muda dados.
--
-- Ao tocar numa corrida em "Minhas corridas", o app mostra o recibo:
-- motorista vê valor, taxa VELO descontada, dinâmica, Velo Coin no acerto e
-- quanto ficou para ele; passageiro vê valor, Velo Coin usado, total pago e
-- Velo Coin ganho. Os dois veem a outra parte (primeiro nome), o carro e a
-- nota que deram. Só quem participou da corrida consegue ler.

create or replace function public.ride_receipt(p_ride uuid)
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  r public.rides;
  v_is_driver boolean;
  v jsonb;
begin
  select * into r from public.rides where id = p_ride;
  if not found or (r.passenger_id is distinct from v_uid and r.driver_id is distinct from v_uid) then
    raise exception 'Corrida não encontrada';
  end if;
  v_is_driver := (r.driver_id = v_uid);

  v := jsonb_build_object(
    'role', case when v_is_driver then 'driver' else 'passenger' end,
    'category_name', (select c.name from public.ride_categories c where c.code = r.category),
    'commission_pct', case when r.fare_cents > 0 then round(r.commission_cents * 100.0 / r.fare_cents, 1) else 0 end,
    'my_rating', (select x.stars from public.ride_ratings x where x.ride_id = r.id and x.rater_id = v_uid),
    'coin_earned_cents', case when v_is_driver then 0 else coalesce(
      (select sum(l.amount_cents) from public.velo_cash_ledger l
        where l.ride_id = r.id and l.user_id = r.passenger_id and l.kind = 'cashback'), 0) end,
    'other', case
      when v_is_driver then (select jsonb_build_object('name', split_part(p.full_name, ' ', 1))
                               from public.profiles p where p.id = r.passenger_id)
      when r.driver_id is not null then (
        select jsonb_build_object(
          'name', split_part(p.full_name, ' ', 1),
          'photo_path', p.photo_path,
          'vehicle', (select jsonb_build_object('model', ve.model, 'color', ve.color, 'plate', ve.plate)
                        from public.vehicles ve where ve.driver_id = r.driver_id))
          from public.profiles p where p.id = r.driver_id)
    end
  );
  return v;
end;
$$;

revoke execute on function public.ride_receipt(uuid) from public, anon;
grant execute on function public.ride_receipt(uuid) to authenticated;
