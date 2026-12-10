/**
 * Versão mostrada no app.
 * - VERSAO (1.0.0) é a versão do Android: só muda quando sai APK novo. Se mudasse a cada
 *   atualização automática, o celular deixaria de receber atualizações sem reinstalar.
 * - PACOTE sobe a cada atualização enviada (eas update). É o número para conferir se chegou.
 *   Pacote 33: conserto da tela branca — prova do módulo nativo de áudio,
 *   ErrorBoundary na raiz e nas telas de corrida, blindagem da rota.
 */
import Constants from 'expo-constants';

export const PACOTE = 33;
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

// Workflow EAS Update roda com Node 22 (eas-cli exige >= 22)
