-- Velo 15 - Economia para o plano gratuito (tempo real)
--
-- Problema: a tabela rides estava no tempo real. Durante a corrida o taxímetro
-- atualiza a linha a cada poucos segundos, e cada atualização virava 2 mensagens
-- (passageiro e motorista) e 2 downloads da corrida inteira. O plano gratuito tem
-- 2 milhões de mensagens e 5 GB de tráfego por mês.
--
-- Solução: só a mudança de STATUS (pedida, aceita, a caminho, em andamento,
-- finalizada, cancelada) gera um aviso curto, enviado num canal privado de cada
-- usuário ("u:<id>"). O app recebe o aviso e busca a corrida uma vez.
-- A tabela rides sai do tempo real; drivers continua (posição do carro para o passageiro).
--
-- Seguro: se o Realtime não existir (banco local de teste), nada é feito.
-- O aviso nunca impede a criação ou atualização de uma corrida.

create or replace function public.broadcast_ride_status()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_payload jsonb;
  v_user uuid;
begin
  if tg_op = 'UPDATE' and new.status is not distinct from old.status
     and new.driver_id is not distinct from old.driver_id then
    return new;
  end if;
  if to_regprocedure('realtime.send(jsonb,text,text,boolean)') is null then
    return new;
  end if;
  v_payload := jsonb_build_object('id', new.id, 'status', new.status);
  foreach v_user in array array_remove(array[new.passenger_id, new.driver_id,
      case when tg_op = 'UPDATE' then old.driver_id end], null)
  loop
    begin
      execute 'select realtime.send($1, $2, $3, true)'
        using v_payload, 'ride', 'u:' || v_user::text;
    exception when others then
      null; -- o app tem consulta de reserva
    end;
  end loop;
  return new;
end;
$$;

revoke execute on function public.broadcast_ride_status() from public, anon, authenticated;

drop trigger if exists on_ride_broadcast on public.rides;
create trigger on_ride_broadcast
  after insert or update of status, driver_id on public.rides
  for each row execute function public.broadcast_ride_status();

-- canal privado: cada usuário só escuta o próprio "u:<id>"
do $$
begin
  if to_regclass('realtime.messages') is not null then
    execute 'drop policy if exists velo_user_channel_read on realtime.messages';
    execute $p$create policy velo_user_channel_read on realtime.messages
      for select to authenticated
      using (realtime.topic() = 'u:' || (select auth.uid())::text
             and realtime.messages.extension = 'broadcast')$p$;
  end if;
end $$;

-- rides sai do tempo real (o taxímetro gerava milhares de mensagens por dia)
do $$
begin
  if exists (select 1 from pg_publication_tables
              where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'rides') then
    alter publication supabase_realtime drop table public.rides;
  end if;
end $$;
