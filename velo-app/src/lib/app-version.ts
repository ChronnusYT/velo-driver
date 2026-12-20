/**
 * Versão mostrada no app.
 * - VERSAO (1.0.0) é a versão do Android: só muda quando sai APK novo. Se mudasse a cada
 *   atualização automática, o celular deixaria de receber atualizações sem reinstalar.
 * - PACOTE sobe a cada atualização enviada (eas update). É o número para conferir se chegou.
 *   Pacote 33: conserto da tela branca — prova do módulo nativo de áudio,
 *   ErrorBoundary na raiz e nas telas de corrida, blindagem da rota.
 *   Pacote 34: aviso de atualização disponível — verificação de atualização
 *   (só verifica, nunca baixa) + notificação local e banner no app.
 *   Pacote 35: Sistema de Design e Fluxo — CTA Coral no lugar do amarelo,
 *   fluxo de atualização estilo iPhone religado em Configurações, aviso
 *   de atualização (Pacote 34) incluído junto, PIN de segurança opcional.
 *   Pacote 36: Redesign completo — botão de engrenagem de Configuração na
 *   tela inicial do passageiro (e do motorista), telas de login, recuperação
 *   (3 etapas visuais), cadastro e destino redesenhadas no visual do
 *   protótipo, e trava de 150 km: destino fora da área não mostra preço.
 *   Pacote 37: cores azul + verde, foto aprovada, Velo Coin, PF/MEI,
 *   planejamento de ganhos, manutenção, novas categorias, Giro-Back oculto.
 *   Pacote 38: fundo azul VELO com linhas de rota brancas na abertura, login,
 *   cadastro e recuperar senha, e topo azul nas telas do Menu.
 *   Pacote 39: aparência Liquid Glass no painel de baixo do mapa e nos botões
 *   redondos (menu, configuração, reportar), para motorista e passageiro.
 *   Pacote 40: Menu e Configuração sem repetição, textos e espaços menores,
 *   perfil com dados escondidos, olho nos ganhos, cartão na maquininha,
 *   dados completos do motorista, gravação em pop-up, tela de permissões,
 *   miniaturas de mapa e nomes de voz.
 *   Pacote 41: permissões pedidas direto pelas janelas do próprio celular
 *   (sem a tela de permissões da VELO). Escolha da corrida no estilo dos
 *   apps grandes: cartão de rota, categorias em grupos com selo de melhor
 *   valor, linha de pagamento e botão em degradê azul da marca.
 *   Pacote 42: chamada em destaque verde com R$/km, R$/h, selo de
 *   rentabilidade e aviso de área de risco; áreas bloqueadas; checklist da
 *   moto e selfie com nova tentativa e bloqueio na 3ª recusa.
 *   Pacote 43: "Ficar online" rápido (GPS com limite de 6 s e posição
 *   recente, banco com tempo máximo, etapas visíveis, "Tentar de novo");
 *   sem textos cortados e sem botões "em breve" sem função.
 *   Pacote 44: fecha os P0 do piloto — busca com tempo limite e estado
 *   "nenhum motorista aceitou ainda", código de embarque sempre ativo
 *   (sem interruptor), selfie do dia com status ao vivo, escolha PF/MEI
 *   obrigatória no cadastro do motorista e trava antifraude contra
 *   chamadas falsas (aparelho registrado; servidor no SQL Velo 42).
 *   Pacote 48: painel do motorista no azul da logo e fechado só com o
 *   "Procurando corridas" (sem Solicitações/Preferências aparecendo), radar
 *   novo com pedidos na região, e detalhes da corrida em Minhas corridas
 *   (recibo com taxa descontada, Velo Coin, dinâmica e linha do tempo).
 *   Pacote 49: cartões de MEI e selfie com "x" para fechar (voltam quando o
 *   app é aberto de novo).
 *   Pacote 50: trajeto pelas ruas no mapa do passageiro durante a busca
 *   ("Procurando motorista") — antes caía na linha tracejada reta
 *   origem→destino; reaproveita a rota da estimativa.
 *   Pacote 52: dica da rota real (km/min pelas ruas, com paradas) na
 *   estimativa e no pedido (estimate_fares_v4/request_ride_v4); o
 *   servidor valida a dica e precifica. Sem as funções novas no
 *   servidor, volta sozinho para as atuais (v3/v2/v1).
 *   Pacote 53: sem trava de pedido anterior — busca retomada mostra
 *   continuar procurando (renova), "Pedir outra corrida" (cancela o
 *   pedido anterior e libera planejar outra) e cancelar bem visível;
 *   corrida com motorista retoma direto nela, com cancelar em todos
 *   os estados e sem o erro seco "já tem uma corrida em andamento"
 *   (o servidor, Velo 55, substitui o pedido sem motorista). Carros
 *   por perto grandes e andando no mapa (interpolação entre as
 *   atualizações de 30 s), na home, na escolha e na busca; carro do
 *   motorista andando com tempo/horário de chegada ao embarque e ao
 *   desembarque, duração + horário na estimativa e selecionar
 *   embarque/destino arrastando o mapa (pino fixo no centro).
 *   Pacote 56: tempo de plataforma no cartão do menu ("Novo",
 *   "X meses", "1 ano", "+ X anos"), atualizando sozinho.
 *   Pacote 58: "Confirme o local de embarque" no padrão da 99 (pino fixo
 *   com balão, sobe ao arrastar, endereço e confirmar) depois do destino;
 *   saíram os botões "Embarque/Destino no mapa" e o aviso de embarque longe.
 *   Pacote 59: erro do preço aparece na tela com "Tentar de novo" (antes o
 *   spinner de "Escolha a categoria" girava para sempre); com destino
 *   escolhido o GPS não troca mais o embarque confirmado.
 *   Pacote 60: embarque definido assim que o GPS responde (endereço chega
 *   depois, com limite de 8 s); permissão de localização com limite;
 *   registro de falha: se um erro fechar o app, a mensagem aparece na
 *   próxima abertura.
 *   Pacote 61: motivo da dinâmica visível antes de pedir e na oferta
 *   do motorista (Velo 60); lint de carros derivados no render.
 *   Pacote 62: correções da simulação de 20/12 — embarque sem alternar
 *   (só arrasto do dedo busca endereço, 25 m, cache, um mapa por vez),
 *   busca em folha baixa (0–60 s, 60–180 s, decisão após 180 s), posição
 *   do motorista enviada de verdade sem segundo plano, cadastro do
 *   motorista sem becos sem saída (PF, corrigir dados, carro/moto, Pix,
 *   documentos opcionais, aprovação automática), motorista vê só o ganho
 *   na corrida ativa e na avaliação, comissão vigente no Planejamento,
 *   textos de código/cancelamento corretos e carregamentos que sempre param.
 */
import Constants from 'expo-constants';

export const PACOTE = 62;
export const VERSAO = Constants.expoConfig?.version ?? '1.0.0';

type UpdatesModule = typeof import('expo-updates');
function updates(): UpdatesModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-updates') as UpdatesModule;
  } catch {
    return null;
  }
}

/** Data da atualização em uso (null = versão que veio no APK). */
export function updateInfo(): { date: Date | null; channel: string | null } {
  const U = updates();
  if (!U || !U.isEnabled || U.isEmbeddedLaunch) return { date: null, channel: U?.channel ?? null };
  return { date: U.createdAt ?? null, channel: U.channel ?? null };
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Trava global: verificação/download/reinício nunca rodam em paralelo.
 *  Sem ela, o automático + o manual disputavam o mesmo download e o
 *  reloadAsync era chamado duas vezes, fechando o app em loop. */
let updateRunning = false;

/**
 * Baixa atualização em segundo plano. NUNCA reinicia o app.
 *
 * NÃO é mais usada na abertura do app — o automático foi desligado
 * (checkAutomatically NEVER) porque disputava com o manual e fechava
 * o app em loop. Para aplicar na hora, usar installUpdateInteractive()
 * (botão "Buscar atualização").
 */
export async function applyUpdateNow(): Promise<'atualizado' | 'baixado' | 'indisponivel' | string> {
  // Mantida só por compatibilidade — NÃO é mais chamada ao abrir o app.
  // Se um dia voltar a ser usada, a trava impede rodar junto com o manual.
  if (updateRunning) return 'baixado';
  const U = updates();
  if (!U || !U.isEnabled || __DEV__) return 'indisponivel';
  updateRunning = true;
  try {
    const check = await U.checkForUpdateAsync();
    if (!check.isAvailable) return 'atualizado';
    await U.fetchUpdateAsync();
    return 'baixado';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    updateRunning = false;
  }
}

export type UpdateStage = 'verificando' | 'baixando' | 'instalando' | 'reiniciando';

export interface UpdateCheckOnlyResult {
  /** true quando a verificação rodou e há atualização nova no servidor. */
  available: boolean;
  /** Identificador da atualização disponível (id do manifesto), para não
   *  avisar duas vezes sobre a mesma versão. null quando não há atualização
   *  ou quando o id não pôde ser lido. */
  updateId: string | null;
  /** false quando não foi possível verificar (updates desligado, __DEV__,
   *  outra verificação/instalação em andamento, ou erro de rede). Nesse
   *  caso, quem chamou não deve mudar nenhum estado guardado. */
  checked: boolean;
}

/**
 * Verifica se há atualização disponível, SEM baixar nada.
 *
 * Reutiliza o carregador protegido `updates()` (require em try/catch, igual
 * ao resto deste arquivo). Só verifica: o download e o reinício continuam
 * exclusivos do fluxo manual (installUpdateInteractive e applyUpdateNow).
 */
export async function checkUpdateAvailable(): Promise<UpdateCheckOnlyResult> {
  if (updateRunning) return { available: false, updateId: null, checked: false };
  const U = updates();
  if (!U || !U.isEnabled || __DEV__) return { available: false, updateId: null, checked: false };
  try {
    const check = await U.checkForUpdateAsync();
    if (!check.isAvailable) return { available: false, updateId: null, checked: true };
    // O resultado traz o manifesto da atualização (Android pode trazer
    // manifestString, o JSON do manifesto, em vez do objeto).
    const anyCheck = check as unknown as {
      manifest?: { id?: unknown; createdAt?: unknown };
      manifestString?: unknown;
    };
    let id: string | null = null;
    const mid = anyCheck.manifest?.id;
    if (typeof mid === 'string' && mid) id = mid;
    if (!id && typeof anyCheck.manifestString === 'string' && anyCheck.manifestString) {
      try {
        const parsed = JSON.parse(anyCheck.manifestString) as { id?: unknown };
        if (typeof parsed.id === 'string' && parsed.id) id = parsed.id;
      } catch {
        id = null;
      }
    }
    if (!id) {
      const created = anyCheck.manifest?.createdAt;
      const d =
        created instanceof Date
          ? created
          : typeof created === 'string'
            ? new Date(created)
            : null;
      if (d && !Number.isNaN(d.getTime())) id = `criada-em-${d.toISOString()}`;
    }
    return { available: true, updateId: id ?? 'disponivel', checked: true };
  } catch {
    return { available: false, updateId: null, checked: false };
  }
}

export type InstallUpdateResult =
  | 'atualizado' // não havia atualização disponível
  // fetch concluído + reloadAsync chamado. Na prática o JS reinicia dentro do
  // reloadAsync, então este retorno quase nunca é observado — existe para o tipo.
  | 'instalado'
  // Há corrida ativa (ou não foi possível confirmar): só baixou, sem reiniciar.
  | 'adiado-corrida'
  // Updates desligado / __DEV__ / Expo Go.
  | 'indisponivel'
  // Download concluído, mas o reloadAsync falhou. A atualização já está baixada
  // e será aplicada na próxima abertura a frio — nunca tentar reload em loop.
  | 'falha-reinicio'
  | string; // mensagem de erro da verificação ou do download

export interface InstallUpdateCallbacks {
  /** Chamado a cada mudança de etapa. O progresso é por etapa (0 a 1): o
   *  expo-updates não informa a % real do download, então a barra é uma
   *  indicação de etapa — ver o overlay, que avança sozinho até 80% enquanto baixa. */
  onStage: (stage: UpdateStage, progress: number) => void;
}

/**
 * Fluxo interativo estilo iPhone (botão "Buscar atualização" em Configurações):
 * verifica → baixa → instala → reinicia o app sozinho (fecha e abre).
 *
 * Regras de segurança:
 * 1. Nunca reinicia durante corrida ativa (opts.hasActiveRide): nesse caso só
 *    baixa em segundo plano e devolve 'adiado-corrida'.
 * 2. reloadAsync() é chamado UMA única vez, só depois de fetchUpdateAsync()
 *    resolvido, e só depois de a tela de "Reiniciando…" ter pintado (800 ms).
 *    Antes, o reload acontecia no meio da renderização e o Android ficava com
 *    a tela branca (ver LEIA-ME.md).
 * 3. Se o reload falhar, devolve 'falha-reinicio' e NÃO tenta de novo em loop.
 */
export async function installUpdateInteractive(
  { onStage }: InstallUpdateCallbacks,
  opts: { hasActiveRide: boolean },
): Promise<InstallUpdateResult> {
  if (updateRunning) return 'baixado';
  const U = updates();
  if (!U || !U.isEnabled || __DEV__) return 'indisponivel';
  updateRunning = true;
  try {
    onStage('verificando', 0.05);
    const check = await U.checkForUpdateAsync();
    if (!check.isAvailable) {
      updateRunning = false;
      return 'atualizado';
    }

    // Corrida ativa: baixa e para por aqui. Reiniciar no meio da corrida
    // derrubaria o mapa, o chat e o acompanhamento na tela.
    onStage('baixando', 0.3);
    await U.fetchUpdateAsync();
    if (opts.hasActiveRide) {
      updateRunning = false;
      return 'adiado-corrida';
    }

    onStage('instalando', 0.9);
    await sleep(400);
    onStage('reiniciando', 1);
    // Espera a tela de "Reiniciando…" pintar de verdade antes de reiniciar.
    await sleep(800);
    try {
      await U.reloadAsync();
    } catch {
      updateRunning = false;
      return 'falha-reinicio';
    }
    return 'instalado';
  } catch (e) {
    updateRunning = false;
    return e instanceof Error ? e.message : String(e);
  }
}

// Workflow EAS Update roda com Node 22 (eas-cli exige >= 22)
