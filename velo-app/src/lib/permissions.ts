import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';

import { registerPushToken } from './notifications';

/**
 * Permissões do aparelho (Pacote 41): na primeira abertura depois do login,
 * o app pede cada permissão direto pela janela do próprio celular (a mesma
 * de "Permitir que o app grave áudio?"), uma depois da outra — sem tela nossa
 * no meio. Quem negar pode liberar depois nos ajustes do celular; cada
 * função também pede de novo na hora em que for usada.
 *
 * A chave é nova (".nativo"): quem tocou "Agora não" na tela antiga do
 * Pacote 40 recebe as janelas do celular uma vez. O que já estiver
 * permitido passa direto, sem janela.
 */
const NATIVE_DONE_KEY = 'velo.permissoes.nativo.v1';

export function permissionsDone(): boolean {
  try {
    return Storage.getItemSync(NATIVE_DONE_KEY) === '1';
  } catch {
    return true; // sem armazenamento: não trava a entrada no app
  }
}

export function markPermissionsDone() {
  try {
    Storage.setItemSync(NATIVE_DONE_KEY, '1');
  } catch {
    // sem armazenamento: segue mesmo assim
  }
}

/** Pede uma permissão; erro ou recusa nunca impedem a próxima. */
async function step(fn: () => Promise<unknown>) {
  try {
    await fn();
  } catch {
    // segue para a próxima
  }
}

/**
 * Sequência de janelas nativas: localização, notificações, câmera e
 * microfone. A localização "o tempo todo" do motorista não entra aqui: no
 * Android ela não tem janela, só abre os ajustes — fica para quando ele
 * ficar online (background-location.ts já pede nessa hora).
 */
export async function requestNativePermissions() {
  await step(() => Location.requestForegroundPermissionsAsync());
  await step(async () => {
    const r = await Notifications.requestPermissionsAsync();
    if (r.status === 'granted') void registerPushToken();
  });
  await step(() => ImagePicker.requestCameraPermissionsAsync());
  await step(async () => {
    // expo-audio só existe nos APKs a partir do Velo 33: sem ele, pula
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const audio = require('expo-audio') as typeof import('expo-audio');
    await audio.AudioModule?.requestRecordingPermissionsAsync?.();
  });
  markPermissionsDone();
}
