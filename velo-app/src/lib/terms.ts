/**
 * Termos de Uso e Política de Privacidade exibidos no app.
 * Versão preliminar: revisar com advogado e preencher razão social e CNPJ antes do lançamento.
 * Ao mudar o texto de forma relevante, troque TERMS_VERSION: quem aceitou a versão antiga
 * é levado a aceitar de novo.
 */
export const TERMS_VERSION = '2026-12';

export interface TermsSection {
  title: string;
  body: string[];
}

export const TERMS_OF_USE: TermsSection[] = [
  {
    title: '1. Quem somos',
    body: [
      'A VELO Driver é uma plataforma de tecnologia que conecta passageiros a motoristas parceiros autônomos nas cidades onde houver motoristas parceiros disponíveis. A VELO não presta o serviço de transporte e não emprega os motoristas.',
    ],
  },
  {
    title: '2. Conta',
    body: [
      'Para usar o app é preciso ter 18 anos ou mais e informar dados verdadeiros. A conta é pessoal e intransferível.',
      'A VELO pode suspender contas com fraude, dados falsos ou violação destas regras.',
    ],
  },
  {
    title: '3. Motorista parceiro',
    body: [
      'O motorista é autônomo: escolhe quando fica online e pode recusar corridas sem penalidade.',
      'Requisitos: CNH válida com observação EAR, veículo em bom estado e ausência de antecedentes impeditivos.',
      'O motorista responde pela conduta na corrida, pelo veículo e pelas obrigações fiscais da sua atividade.',
    ],
  },
  {
    title: '4. Preço e comissão',
    body: [
      'O preço aparece antes do pedido. Pode mudar se o destino for alterado.',
      'A VELO retém uma taxa de intermediação sobre o valor da corrida, informada ao motorista no app.',
    ],
  },
  {
    title: '5. Giro-Back',
    body: [
      'O motorista recebe uma bonificação por km e tempo, contada apenas com passageiro a bordo, entre o início e o fim da viagem no app. Os valores podem mudar com aviso prévio de 7 dias. Leituras de GPS impossíveis são descartadas.',
    ],
  },
  {
    title: '6. Acerto semanal',
    body: [
      'Enquanto o pagamento é feito direto ao motorista (Pix, dinheiro ou cartão na maquininha dele; cartão cadastrado no app está em construção), toda semana é fechado um acerto: Giro-Back menos comissão menos parcelas do Velo Carry.',
      'Saldo positivo é pago pela VELO ao motorista. Saldo negativo é pago pelo motorista à VELO via Pix.',
    ],
  },
  {
    title: '7. Velo Carry',
    body: [
      'O motorista pode contratar serviços de parceiros (oficinas, lava-jatos, locadoras e outros). O serviço é contratado entre o motorista e o parceiro.',
      'Ao contratar, o motorista autoriza a VELO a lançar as parcelas no acerto semanal e repassá-las ao parceiro.',
      'O desconto semanal tem um teto proporcional aos ganhos da semana, exibido no app. Parcela que não couber passa para a semana seguinte. Parcela adiada duas vezes suspende o plano até ser paga.',
      'Planos com carência só dão direito ao benefício depois do primeiro pagamento e do prazo do plano.',
      'A VELO recebe comissão dos parceiros. Seguros só são oferecidos por corretora registrada na SUSEP.',
      'Funções de segurança e localização nunca são bloqueadas por dívida.',
    ],
  },
  {
    title: '8. Bônus e níveis',
    body: [
      'Níveis, bônus e prêmios são liberalidades da VELO, com critérios publicados no app. Não são salário, não geram direito adquirido e não criam vínculo de emprego.',
    ],
  },
  {
    title: '9. Segurança',
    body: [
      'O botão de emergência avisa a central VELO com a sua localização e facilita a ligação para o 190. Alertas falsos podem levar à suspensão da conta.',
      'Se a gravação de segurança for ativada pelo motorista, o passageiro é avisado antes do embarque. As imagens servem só para apurar incidentes. É proibido divulgá-las.',
    ],
  },
  {
    title: '10. Conduta proibida',
    body: [
      'Assédio, discriminação, violência, dirigir sob efeito de álcool, armas no veículo, cobrança por fora do app e fraude. Violações levam a suspensão ou exclusão, com direito a pedir revisão.',
    ],
  },
  {
    title: '11. Cancelamento',
    body: ['O passageiro pode cancelar sem custo antes de o motorista chegar ao local de embarque.'],
  },
  {
    title: '12. Foro',
    body: ['Fica eleito o foro do domicílio do consumidor. Nos demais casos, o foro de Natal/RN.'],
  },
];

export const PRIVACY_POLICY: TermsSection[] = [
  {
    title: '1. Dados que coletamos',
    body: [
      'Nome, telefone e e-mail: para a conta, o contato durante a corrida e o suporte.',
      'Localização do passageiro durante o uso: para pedir a corrida e calcular o preço.',
      'Localização do motorista online, inclusive com o app em segundo plano: para oferecer corridas, acompanhar a viagem e calcular o Giro-Back.',
      'CNH e dados do veículo: para habilitar o motorista e proteger os passageiros.',
      'Corridas, avaliações, acertos e parcelas: para cobrança, repasse, qualidade e obrigações fiscais.',
      'Alertas de emergência com a posição: para socorro e apuração de incidentes.',
    ],
  },
  {
    title: '2. Com quem compartilhamos',
    body: [
      'Com o outro lado da corrida: nome, placa, nota e posição durante a viagem.',
      'Com parceiros do Velo Carry: só o necessário para o serviço contratado.',
      'Com autoridades, quando a lei exigir. A VELO não vende dados pessoais.',
      'Prestadores de tecnologia: Supabase (banco de dados), Expo e Google Firebase (notificações), Google e LocationIQ (mapas e endereços).',
    ],
  },
  {
    title: '3. Por quanto tempo',
    body: [
      'Dados da conta: enquanto ela estiver ativa. Corridas e pagamentos: 5 anos, por obrigação fiscal. Registros de acesso: 6 meses, conforme o Marco Civil da Internet.',
    ],
  },
  {
    title: '4. Seus direitos',
    body: [
      'Você pode pedir acesso, correção, anonimização, exclusão e portabilidade dos seus dados, e saber com quem foram compartilhados. Pedidos são respondidos em até 15 dias.',
    ],
  },
  {
    title: '5. Segurança',
    body: [
      'Usamos criptografia na comunicação e controle de acesso por usuário em cada tabela do banco de dados. Incidentes relevantes são comunicados à ANPD e aos titulares afetados.',
    ],
  },
];
