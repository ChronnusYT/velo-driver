-- Velo 18 - Ajuste de taxas (comissão 15% e mínima do VELO Carro R$ 8,00)
-- Antes: comissão 10%, mínima do Carro R$ 7,00. A moto continua com a mínima geral (R$ 7,00).
update public.fare_settings set commission_pct = 15 where id = 1;
update public.ride_categories set min_fare_cents = 800 where code = 'carro';

select s.commission_pct as comissao, (select min_fare_cents from public.ride_categories where code = 'carro') as minima_carro
  from public.fare_settings s where s.id = 1;
