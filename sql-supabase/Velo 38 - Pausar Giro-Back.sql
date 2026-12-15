-- Velo 38 - Pausar Giro-Back durante o piloto
-- Pedido do Riccardo (15/12/2026): "a função Giro-Back não vamos usar agora".
-- O app (Pacote 37) já esconde o Giro-Back e o taxímetro. Aqui o valor por
-- km e por minuto vai para zero, então as próximas corridas não somam
-- Giro-Back no acerto semanal. O que já foi somado antes continua no acerto.
--
-- Valores ANTES desta mudança (para religar depois do piloto):
--   giroback_per_km_cents  = 10   (R$ 0,10 por km)
--   giroback_per_min_cents = 0    (R$ 0,00 por minuto)
-- Para religar: update public.fare_settings set giroback_per_km_cents = 10, giroback_per_min_cents = 0 where id = 1;

update public.fare_settings set giroback_per_km_cents = 0, giroback_per_min_cents = 0 where id = 1;
