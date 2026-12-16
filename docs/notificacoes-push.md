# Notificações push da VELO — por que não chegavam e como ligar

## Diagnóstico (16/12/2026)
- O banco envia os avisos certo: o Expo responde `200` e aceita a mensagem.
- No recibo de entrega, o Expo responde: **"Failed to authenticate with the FCM server"**.
- No expo.dev → projeto **velo** → **Credentials**, não há nenhuma credencial Android
  (nem iOS). Sem a chave do Firebase (FCM V1), o Expo não consegue entregar ao celular.
- Além disso, de 15/12 20:56 até o conserto do Velo 51, nenhuma corrida foi criada
  (erro da antifraude), então os avisos de "Nova corrida" nem eram disparados.

## Como ligar no Android (feito por você, a chave nunca vai para o chat nem para o git)
1. https://console.firebase.google.com → projeto da VELO (o mesmo do app `br.com.velo.app`).
2. Engrenagem → **Configurações do projeto** → **Contas de serviço** →
   **Gerar nova chave privada** → baixa um arquivo JSON. Guarde fora da pasta do projeto.
3. https://expo.dev/accounts/chronnusyt/projects/velo/credentials →
   **Add application identifier** → `br.com.velo.app`.
4. Dentro dele: **FCM V1 service account key** → **Add a service account key** →
   envie o JSON do passo 2.
5. Pronto: não precisa gerar APK novo nem atualização. Peça uma corrida de teste;
   o motorista online a até 15 km recebe "Nova corrida".

Se o app foi gerado com outro projeto Firebase, use a chave **desse mesmo** projeto
(o do `google-services.json` usado no build).

## iPhone
Push no iPhone precisa da chave APNs da Apple (conta Apple Developer paga) e de um build
iOS pelo EAS. Hoje o app é distribuído como APK Android.
