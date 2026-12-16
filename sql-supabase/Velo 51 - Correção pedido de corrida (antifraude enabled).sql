-- Velo 51 - Correção pedido de corrida (antifraude: campo enabled)
-- Pode rodar mais de uma vez. Não apaga nada.
--
-- Causa do erro "record s has no field enabled" ao pedir corrida
-- (16/12/2026, continua depois do Velo 49):
-- as travas antifraude que estão no banco (guard_ride_request,
-- guard_ride_start, guard_ride_finish e guard_ride_cancel) fazem
-- "if not s.enabled" lendo public.fraud_settings, mas essa tabela não tem a
-- coluna enabled. Todo pedido de corrida passa por guard_ride_request e quebra.
-- (guard_ride_finish e guard_ride_cancel foram criadas direto no banco e
-- não estão nos arquivos do projeto.)
--
-- Correção: cria a coluna enabled, ligada (true), para as travas funcionarem
-- como foram pensadas. Para desligar a antifraude depois, basta:
--   update public.fraud_settings set enabled = false where id = 1;

alter table public.fraud_settings add column if not exists enabled boolean not null default true;

-- Conferência (só leitura):
-- select enabled from public.fraud_settings where id = 1;   -- deve ser true
-- Depois peça uma corrida pelo app do passageiro: não pode mais dar o erro.

-- Complemento (16/12, 18:40): as mesmas travas do banco leem nomes de campo
-- que não existem em fraud_settings (a tabela usa requests_max no plural etc.).
-- Cria os campos com os nomes que as travas esperam, copiando os valores que
-- já estão configurados. Não muda nem apaga os campos existentes.
alter table public.fraud_settings add column if not exists request_max integer;
alter table public.fraud_settings add column if not exists request_window_min integer;
alter table public.fraud_settings add column if not exists cancel_max integer;
alter table public.fraud_settings add column if not exists cancel_window_min integer;
alter table public.fraud_settings add column if not exists finish_max_km numeric;
update public.fraud_settings
   set request_max        = coalesce(request_max, requests_max),
       request_window_min = coalesce(request_window_min, requests_window_min),
       cancel_max         = coalesce(cancel_max, cancels_max),
       cancel_window_min  = coalesce(cancel_window_min, cancels_window_min),
       finish_max_km      = coalesce(finish_max_km, end_max_km)
 where id = 1;
