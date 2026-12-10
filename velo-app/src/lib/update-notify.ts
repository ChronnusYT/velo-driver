import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { useSyncExternalStore } from 'react';

import Storage from 'expo-sqlite/kv-store';

import { checkUpdateAvailable } from './app-version';

/**
 * Aviso de atualização disponível (Pacote 34).
 *
 * Quando o app abre ou volta para o primeiro plano, verifica se há uma
 * atualização OTA nova no servidor — só verifica, nunca baixa nada
 * (checkUpdateAvailable em app-version.ts).
 * Se houver uma versão nova que ainda não foi avisada:
 * - agenda uma notificação local do celular ("Nova atualização do Velo
 *   Driver disponível — toque para atualizar");
 * - guarda a versão como avisada, para não repetir o aviso sobre ela;
 * - o banner dentro do app (UpdateBanner) mostra "Atualizar agora".
 *
 * A atualização continua manual: nada é baixado ou instalado sozinho.
 * O botão do banner usa o fluxo interativo que já existe
 * (installUpdateInteractive + UpdateOverlay).
 */

const NOTIFIED_KEY = 'velo.update.notificado.v1';
const UPDATE_CHANNEL_ID = 'atualizacoes';
const TAP_TYPE = 'update-available';

export type UpdateNotifyResult =
  | 'notificado' // versão nova: banner ligado + notificação local enviada
  | 'ja-notificado' // versão nova, mas já avisada antes
  | 'sem-atualizacao' // verificação ok, nada novo no servidor
  | 'indisponivel' // não foi possível verificar (updates desligado, __DEV__, sem rede)
  | 'em-andamento' // já havia uma verificação rodando
  | string; // mensagem de erro da verificação

export interface UpdateNotifyState {
  /** Há uma atualização nova esperando decisão do usuário. */
  available: boolean;
  /** Identificador da atualização (id do manifesto). */
  updateId: string | null;
  /** O usuário dispensou o banner desta versão (não apaga o aviso já enviado). */
  dismissed: boolean;
  /** O usuário tocou na notificação local e ainda não foi levado à tela de atualização. */
  tapPending: boolean;
}

const initialState: UpdateNotifyState = {
  available: false,
  updateId: null,
  dismissed: false,
  tapPending: false,
};

let state: UpdateNotifyState = initialState;
const listeners = new Set<() => void>();
let checking = false;

function setState(patch: Partial<UpdateNotifyState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

/** Hook: re-renderiza quando o aviso de atualização muda. */
export function useUpdateNotify(): UpdateNotifyState {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => state,
  );
}

/** Versão da última atualização já notificada (null = nenhuma). */
function getNotifiedUpdateId(): string | null {
  try {
    return Storage.getItemSync(NOTIFIED_KEY);
  } catch {
    return null;
  }
}

function setNotifiedUpdateId(id: string | null) {
  try {
    if (id) Storage.setItemSync(NOTIFIED_KEY, id);
    else Storage.removeItemSync(NOTIFIED_KEY);
  } catch {
    // sem armazenamento: o aviso pode repetir na próxima abertura
  }
}

/** Esconde o banner desta versão (o aviso local já enviado não é apagado). */
export function dismissAvailableUpdate() {
  if (state.available) setState({ dismissed: true });
}

/** A atualização foi instalada ou baixada: não há mais nada esperando. */
export function clearAvailableUpdate() {
  setState({ available: false, updateId: null, dismissed: false });
}

/** Canal próprio (Android) para os avisos de atualização. */
async function ensureUpdateChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(UPDATE_CHANNEL_ID, {
    name: 'Atualizações do app',
    description: 'Avisos de novas versões do Velo Driver',
    // eslint-disable-next-line import/namespace -- enum existe (TS confirma); falso positivo do plugin import
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#00CD95',
  });
}

/**
 * Agenda a notificação local. Só envia se a permissão já estiver concedida:
 * este aviso não pede permissão sozinho (o app já pede no fluxo de corridas,
 * em registerPushToken). Devolve false quando não foi possível notificar.
 */
async function scheduleUpdateNotification(): Promise<boolean> {
  try {
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return false;
    await ensureUpdateChannel();
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Nova atualização do Velo Driver disponível',
        body: 'Toque para atualizar e receber as novidades.',
        data: { type: TAP_TYPE },
      },
      // O canal vai no trigger (ChannelAwareTriggerInput), não no content:
      // NotificationContentInput não aceita channelId no SDK 58.
      trigger: { channelId: UPDATE_CHANNEL_ID },
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Verifica se há atualização nova e avisa (uma vez por versão).
 *
 * - Só verifica: nunca baixa nem instala.
 * - Se não foi possível verificar, não muda nada guardado.
 * - Se não há atualização, limpa a versão avisada (a próxima versão nova
 *   avisa de novo) e apaga o banner.
 * - Se há atualização nova já avisada, só religa o banner, sem notificar
 *   de novo. Dispensar o banner vale para esta versão: uma versão mais
 *   nova mostra o banner de novo.
 * - Se há atualização nova nunca avisada, agenda a notificação local,
 *   guarda a versão e religa o banner.
 */
export async function checkForUpdateAndNotify(): Promise<UpdateNotifyResult> {
  if (checking) return 'em-andamento';
  checking = true;
  try {
    const check = await checkUpdateAvailable();
    if (!check.checked) return 'indisponivel';
    if (!check.available || !check.updateId) {
      setNotifiedUpdateId(null);
      setState({ available: false, updateId: null, dismissed: false });
      return 'sem-atualizacao';
    }
    const notifiedId = getNotifiedUpdateId();
    if (notifiedId === check.updateId) {
      setState({
        available: true,
        updateId: check.updateId,
        // Dispensar vale para esta versão: não reaparece a cada checagem.
        dismissed: state.updateId === check.updateId ? state.dismissed : false,
      });
      return 'ja-notificado';
    }
    // Guarda a versão como avisada só quando a notificação local foi
    // enviada: se a permissão ainda não foi concedida, a próxima checagem
    // tenta de novo (sem pedir permissão) — o banner já mostra o aviso.
    const notified = await scheduleUpdateNotification();
    if (notified) setNotifiedUpdateId(check.updateId);
    setState({ available: true, updateId: check.updateId, dismissed: false });
    return 'notificado';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  } finally {
    checking = false;
  }
}

// Toque na notificação local: leva à tela de atualização (Configurações).
// O listener é registrado ao importar este módulo (mesmo padrão do
// setNotificationHandler em notifications.ts). Não navega direto: guarda
// o toque como pendente e o banner consome quando está montado — assim
// funciona também quando o app estava fechado e abre pelo toque.

function handleNotificationTap(notification: Notifications.Notification) {
  const data = notification.request.content.data as { type?: unknown } | undefined;
  if (data?.type !== TAP_TYPE) return;
  setState({ tapPending: true });
}

let tapListenerRegistered = false;
function registerUpdateTapListener() {
  if (tapListenerRegistered) return;
  tapListenerRegistered = true;
  try {
    Notifications.addNotificationResponseReceivedListener((response) => {
      handleNotificationTap(response.notification);
    });
    // App aberto pelo toque na notificação (estava fechado): a resposta fica
    // guardada e é lida aqui.
    const last = Notifications.getLastNotificationResponse();
    if (last?.notification) handleNotificationTap(last.notification);
  } catch {
    // sem notificações neste ambiente: o banner continua funcionando
  }
}

// Registra ao importar (o _layout importa este módulo).
registerUpdateTapListener();

/** Devolve true se havia um toque pendente (e o consome). */
export function consumePendingUpdateTap(): boolean {
  if (!state.tapPending) return false;
  setState({ tapPending: false });
  try {
    Notifications.clearLastNotificationResponse();
  } catch {
    // sem efeito prático: o toque já foi consumido no estado
  }
  return true;
}
