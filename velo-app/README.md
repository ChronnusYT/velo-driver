# Velo — app de mobilidade (versão piloto)

Um app só, com dois modos: **passageiro** e **motorista**. O modo é escolhido no cadastro.

| Parte | Tecnologia |
|---|---|
| App | Expo SDK 58 + Expo Router + TypeScript |
| Banco, login, tempo real | Supabase (Postgres + RLS + Realtime) |
| Mapa | react-native-maps (Google Maps no Android) |
| Busca de endereço | Edge Function `geocode` (LocationIQ, chave só no servidor) |

## O que já funciona

**Passageiro:** cadastro e login, embarque pela localização atual, destino por busca ou toque longo no mapa, preço estimado, escolha Pix/dinheiro, pedido de corrida, acompanhamento do motorista no mapa em tempo real (nome, nota, carro, placa), ligar para o motorista, cancelar, avaliar, histórico.

**Motorista:** cadastro com CNH (EAR obrigatório) e veículo, tela "em análise" até a aprovação, ficar online/offline, corridas num raio de 5 km a cada 5 s, aceite (só um motorista consegue pegar cada corrida), botões "Estou a caminho → Passageiro embarcou → Finalizar", abrir no Waze/Google Maps, ligar para o passageiro, desistir (a corrida volta para a fila), ganhos do dia, avaliação.

**Segurança no banco:** toda mudança de corrida passa por funções no servidor. O app não consegue alterar preço, status, aprovação nem virar admin. Isso foi testado em `supabase/tests/fluxo_corrida_test.sql` (38 verificações).

**Segundo plano e avisos (Velo 06):** motorista online envia a posição mesmo com a tela apagada (notificação fixa "VELO Driver online"); motoristas a até 5 km recebem push com som "Nova corrida · R$ X"; passageiro recebe push quando a corrida é aceita. **Só funciona no app instalado (APK), não no Expo Go.**

Painel web do admin: https://velo-admin-omega.vercel.app (código em `..\velo-admin`).

## Ainda não tem (fase seguinte)

- Envio de fotos dos documentos (CNH e documento do carro)
- Pagamento dentro do app (no piloto: Pix ou dinheiro direto ao motorista)
- Botão SOS / compartilhar viagem

## Como rodar (Windows PowerShell)

```powershell
cd C:\Users\aquat\Velo\velo-app
npm install
Copy-Item .env.example .env
notepad .env   # cole a URL e a publishable key do Supabase
npx expo start
```

Abra o **Expo Go** no celular e leia o QR Code. O mapa funciona no Expo Go sem chave do Google.

## Configurar o Supabase (uma vez)

1. Crie o projeto **velo** (região São Paulo, `sa-east-1`).
2. **SQL Editor** → cole e rode `supabase/migrations/20261202000001_velo_schema.sql`.
3. **Edge Functions** → crie a função `geocode` com o código de `supabase/functions/geocode/index.ts`.
4. **Edge Functions → Secrets** → crie `LOCATIONIQ_KEY` com uma chave **nova** do LocationIQ (a antiga ficou exposta no código antigo, revogue-a).
5. **Authentication → Providers → Email**: para o piloto você pode desligar "Confirm email" e agilizar os cadastros.
6. **Project Settings → API** → copie a URL e a publishable key para o `.env`.

### Tornar alguém admin e aprovar motoristas (SQL Editor)

```sql
-- você vira admin (troque o e-mail)
update public.profiles set role = 'admin'
where id = (select id from auth.users where email = 'seu@email.com');

-- motoristas aguardando aprovação
select p.full_name, p.phone, d.cnh_number, d.cnh_has_ear, v.plate, v.model, v.color, v.year, d.id
from public.drivers d
join public.profiles p on p.id = d.id
left join public.vehicles v on v.driver_id = d.id
where d.status = 'pending';

-- aprovar (troque o id)
update public.drivers set status = 'approved' where id = 'ID-DO-MOTORISTA';

-- bloquear
update public.drivers set status = 'blocked', is_online = false where id = 'ID-DO-MOTORISTA';
```

### Tarifa

Fica na tabela `fare_settings` (valores em centavos). Os valores de partida são **de exemplo**: bandeirada R$ 4,00 + R$ 1,60/km + R$ 0,25/min, mínimo R$ 7,00, comissão de 10%, raio de 5 km. Ajuste antes do piloto:

```sql
update public.fare_settings set base_fare_cents = 400, per_km_cents = 160,
  per_min_cents = 25, min_fare_cents = 700, commission_pct = 10, search_radius_km = 5;
```

A distância é estimada em linha reta × 1,3. Para o preço exato pela rota, o próximo passo é usar a API de rotas.

## Notificações push (uma vez)

1. Rode no SQL Editor `supabase/migrations/20261203000002_velo_notificacoes.sql` (query **Velo 06 - Notificações de corrida**).
2. `npx eas-cli@latest login` e depois `npx eas-cli@latest init` (grava o projectId no app.json).
3. Firebase Console → novo projeto → adicionar app **Android** com o pacote `br.com.velo.app` → baixar **google-services.json** e colocar na raiz do `velo-app`.
4. Firebase → Configurações do projeto → **Contas de serviço** → **Gerar nova chave privada** (arquivo JSON, NÃO versionar).
5. https://expo.dev → projeto velo → **Credentials** → Android → **FCM V1 service account key** → enviar o JSON do passo 4.

## Gerar o APK para os motoristas (EAS)

```powershell
npm install -g eas-cli
eas login
eas build:configure
eas build --platform android --profile preview
```

Para o build instalado, crie uma chave do **Maps SDK for Android** no Google Cloud e defina `GOOGLE_MAPS_ANDROID_KEY` nas variáveis do EAS.

## Testes

```powershell
npm run typecheck   # TypeScript
npm run lint        # ESLint
npx expo-doctor     # dependências e configuração
```

Teste do banco (num Postgres local, simulando o Supabase):

```bash
psql -d velo -f supabase/tests/supabase_auth_stub.sql
psql -d velo -f supabase/migrations/20261202000001_velo_schema.sql
psql -d velo -f supabase/tests/fluxo_corrida_test.sql   # deve terminar em "TODOS OS TESTES PASSARAM"
```

## Estrutura

```
src/app/         telas (login, signup, passenger, driver, history)
src/components/  mapa, avaliação, componentes visuais
src/hooks/       corrida ativa em tempo real
src/lib/         supabase, login, localização, formatação, tipos
supabase/        schema SQL, Edge Function e testes
```
