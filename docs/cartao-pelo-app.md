# Cartão pelo app (próxima etapa)

**Hoje (Pacote 40 + SQL Velo 39):** o passageiro escolhe "Cartão" e paga com
crédito ou débito na maquininha do motorista. A corrida só vai para motoristas
que marcaram "Tenho maquininha de cartão" em Preferências de chamadas.

**Depois, cartão cadastrado no app.** Para isso é preciso:

1. **Conta num serviço de pagamento** em nome da VELO (por exemplo Mercado Pago,
   Pagar.me ou Stripe), com CNPJ. Só o dono da empresa pode abrir; o serviço
   cobra uma taxa por corrida (em geral 3% a 5% no crédito).
2. **O número do cartão nunca passa pela VELO.** O app usa o componente do
   próprio serviço, que troca o cartão por um código ("token"). A VELO guarda
   só esse código, a bandeira e os 4 últimos dígitos.
3. **Cobrança no servidor:** uma Edge Function no Supabase cobra o valor no fim
   da corrida, usando a chave secreta do serviço (guardada como secret do
   Supabase, nunca no app nem no GitHub).
4. **Aviso de pagamento (webhook):** o serviço avisa a VELO quando o pagamento
   foi aprovado ou recusado; recusa vira "pendência" igual ao calote atual.
5. **Repasse ao motorista:** o valor cai na conta da VELO e entra no acerto
   semanal como crédito do motorista (o mesmo caminho do Velo Coin).
6. **Módulo nativo:** o componente de cartão do serviço normalmente exige um
   APK novo (não chega só por atualização automática).

Próximo passo para começar: escolher o serviço e abrir a conta. Com a conta
aberta, a integração (passos 2 a 5) leva cerca de um pacote de trabalho.
