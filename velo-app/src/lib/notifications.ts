import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';

import { supabase } from './supabase';

/**
 * Notificações do Velo.
 * - Motorista: "Nova corrida" com o GANHO dele (Velo 59), quando entra corrida perto.
 * - Passageiro: "Fulano aceitou sua corrida".
 * Quem envia é o banco (trigger no Supabase -> Expo Push). Aqui o app só
 * pede permissão, cria o canal com som e registra o token do celular.
 * Push não funciona no Expo Go (Android): precisa do app instalado.
 */

// Mostra o aviso com som mesmo com o app aberto
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});

export async function ensureRideChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync('corridas', {
    name: 'Corridas',
    description: 'Novas corridas e avisos da corrida em andamento',
    // eslint-disable-next-line import/namespace -- enum existe (TS confirma); falso positivo do plugin import
    importance: Notifications.AndroidImportance.MAX,
    // toque próprio da VELO (assets/sounds/velo_corrida.wav, registrado no app.json).
    // O Android grava o som do canal na primeira vez: quem já tinha o app precisa
    // reinstalar para ouvir o toque novo.
    sound: 'velo_corrida.wav',
    vibrationPattern: [0, 400, 200, 400],
    // eslint-disable-next-line import/namespace
    lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
    lightColor: '#00CD95',
  });
}

/** Pede permissão, pega o token e salva no Supabase. Silencioso se não for possível (Expo Go, emulador). */
export async function registerPushToken(): Promise<string | null> {
  try {
    await ensureRideChannel();
    if (!Device.isDevice) return null;

    const current = await Notifications.getPermissionsAsync();
    let status = current.status;
    if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
    if (status !== 'granted') return null;

    const projectId = Constants?.expoConfig?.extra?.eas?.projectId ?? Constants?.easConfig?.projectId;
    if (!projectId) return null; // falta rodar "eas init"

    const token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
    await supabase.rpc('set_push_token', { p_token: token });
    return token;
  } catch {
    return null;
  }
}

/** Ao sair da conta, o celular para de receber avisos dela. */
export async function clearPushToken() {
  try {
    await supabase.rpc('set_push_token', { p_token: null });
  } catch {
    // sem internet: o banco troca o token no próximo login
  }
}
