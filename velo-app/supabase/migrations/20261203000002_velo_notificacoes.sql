-- =====================================================================
-- Velo 06 - Notificações de corrida
-- * Motoristas próximos recebem push quando entra uma corrida nova
--   (ou quando uma corrida volta para a fila porque o motorista desistiu).
-- * Passageiro recebe push quando um motorista aceita a corrida.
-- O banco envia direto para o serviço de push do Expo (pg_net),
-- sem chave secreta e sem travar o pedido da corrida.
-- =====================================================================

create extension if not exists pg_net;

-- token de push do celular (motorista e passageiro)
alter table public.profiles add column if not exists push_token text;

-- ninguém lê o token de outra pessoa: leitura de profiles passa a ser por coluna
revoke select on public.profiles from authenticated;
grant select (id, full_name, phone, role, created_at) on public.profiles to authenticated;

create or replace function public.set_push_token(p_token text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if auth.uid() is null then raise exception 'Faça login'; end if;
  if p_token is not null
     and p_token !~ '^(ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$' then
    raise exception 'Token de notificação inválido';
  end if;
  -- um celular pertence a uma conta só: tira o token de quem usou o aparelho antes
  if p_token is not null then
    update public.profiles set push_token = null
     where push_token = p_token and id <> auth.uid();
  end if;
  update public.profiles set push_token = p_token where id = auth.uid();
end;
$$;

revoke execute on function public.set_push_token(text) from public, anon;
grant execute on function public.set_push_token(text) to authenticated;

-- envia mensagens para o Expo Push (no máximo 100 por chamada)
create or replace function public.send_expo_push(p_messages jsonb)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_messages is null or jsonb_array_length(p_messages) = 0 then return; end if;
  perform net.http_post(
    url     := 'https://exp.host/--/api/v2/push/send',
    body    := p_messages,
    headers := '{"Content-Type": "application/json", "Accept": "application/json"}'::jsonb
  );
exception when others then
  -- falha no envio nunca pode impedir a corrida
  raise warning 'push não enviado: %', sqlerrm;
end;
$$;

revoke execute on function public.send_expo_push(jsonb) from public, anon, authenticated;

create or replace function public.notify_ride_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_radius numeric;
  v_msgs jsonb;
  v_driver text;
  v_vehicle text;
  v_token text;
begin
  -- nova corrida na fila (criada agora ou devolvida por um motorista)
  if new.status = 'requested'
     and (tg_op = 'INSERT' or old.status is distinct from 'requested') then
    select fs.search_radius_km into v_radius from public.fare_settings fs where fs.id = 1;

    select coalesce(jsonb_agg(jsonb_build_object(
             'to', t.push_token,
             'title', 'Nova corrida · R$ ' || replace(to_char(new.fare_cents / 100.0, 'FM999990.00'), '.', ','),
             'body', 'Embarque a ' || replace(to_char(t.km, 'FM990.0'), '.', ',') || ' km: '
                     || coalesce(nullif(split_part(new.origin_address, ',', 1), ''), 'local no mapa'),
             'sound', 'default',
             'priority', 'high',
             'channelId', 'corridas',
             'ttl', 60,
             'data', jsonb_build_object('type', 'new_ride', 'rideId', new.id)
           )), '[]'::jsonb)
      into v_msgs
      from (
        select p.push_token,
               public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng) as km
          from public.drivers d
          join public.profiles p on p.id = d.id
         where d.status = 'approved'
           and d.is_online
           and d.lat is not null
           and d.location_updated_at > now() - interval '10 minutes'
           and p.push_token is not null
           and not exists (select 1 from public.rides r
                            where r.driver_id = d.id
                              and r.status in ('accepted', 'arriving', 'in_progress'))
           and public.haversine_km(d.lat, d.lng, new.origin_lat, new.origin_lng) <= v_radius
         order by 2
         limit 100
      ) t;

    perform public.send_expo_push(v_msgs);

  -- motorista aceitou: avisa o passageiro
  elsif tg_op = 'UPDATE' and new.status = 'accepted' and old.status = 'requested' then
    select p.full_name, ve.model || ' ' || ve.color || ' · ' || ve.plate
      into v_driver, v_vehicle
      from public.profiles p
      left join public.vehicles ve on ve.driver_id = p.id
     where p.id = new.driver_id;

    select push_token into v_token from public.profiles where id = new.passenger_id;

    if v_token is not null then
      perform public.send_expo_push(jsonb_build_array(jsonb_build_object(
        'to', v_token,
        'title', coalesce(v_driver, 'Seu motorista') || ' aceitou sua corrida',
        'body', coalesce(v_vehicle, 'Acompanhe pelo app'),
        'sound', 'default',
        'priority', 'high',
        'channelId', 'corridas',
        'data', jsonb_build_object('type', 'ride_accepted', 'rideId', new.id)
      )));
    end if;
  end if;
  return new;
end;
$$;

revoke execute on function public.notify_ride_change() from public, anon, authenticated;

drop trigger if exists on_ride_change_notify on public.rides;
create trigger on_ride_change_notify
  after insert or update of status on public.rides
  for each row execute function public.notify_ride_change();
