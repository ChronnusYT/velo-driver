# Android x iOS: o que cada sistema permite (VELO Driver)

Resumo para decidir os recursos avançados do motorista. Tudo aqui exige um
**APK/IPA novo** (módulo nativo): não chega por atualização automática.

| Recurso | Android | iPhone (iOS) | Situação na VELO |
|---|---|---|---|
| Janela de permissão nativa | Sim | Sim | Feito (Pacote 41) |
| Localização com o app fechado | Sim, "Permitir o tempo todo" (abre os ajustes no Android 11+) | Sim, "Sempre" | Feito |
| Bolha flutuante sobre outros apps | Sim, permissão "Sobrepor a outros apps" (SYSTEM_ALERT_WINDOW) | **Não existe.** Alternativa: Atividade ao Vivo / Dynamic Island e notificações | A fazer (APK) |
| Ler a tela de outros apps (ex.: oferta da Uber/99) | Só pelo **Serviço de Acessibilidade**. O Google Play exige justificativa, aviso destacado e consentimento; uso só para "ganhos" costuma ser recusado | **Não é permitido** | Não recomendado |
| Gravação de áudio | Sim (com aviso) | Sim (com aviso) | Feito (pop-up, Velo 33) |
| Gravação de vídeo com a tela apagada | Só com serviço em primeiro plano e notificação fixa visível | **Não permitido** em segundo plano | A fazer (APK), com aviso ao passageiro |
| Envio de localização na emergência | Sim | Sim | Feito (SOS) |
| Comparação facial automática | Precisa de serviço pago (ex.: AWS Rekognition, ~US$ 1 por 1.000 fotos) ou modelo no aparelho (módulo nativo) | Igual | Hoje: selfie conferida pela equipe, 3 tentativas por dia |

## Regras importantes

- **Gravação de câmera "discreta"** precisa avisar o passageiro (adesivo no
  carro e aviso no app). Gravar alguém sem aviso pode violar a LGPD.
- **Acessibilidade e sobreposição** exigem tela de explicação antes de pedir a
  permissão, ou o Google Play recusa o app.
- O iPhone não deixa nenhum app desenhar por cima de outro: a VELO usaria
  notificação com ações (Aceitar/Recusar) e Atividade ao Vivo.

## Ordem sugerida (quando fizer o próximo APK)

1. Bolha de chamada sobre outros apps (Android) + notificação com ações (iOS).
2. Gravação de vídeo de segurança em primeiro plano, com aviso ao passageiro.
3. Comparação facial automática (decidir entre serviço pago ou modelo no aparelho).
