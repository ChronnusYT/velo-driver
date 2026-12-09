import * as Location from 'expo-location';
import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import * as TaskManager from 'expo-task-manager';
import { Platform } from 'react-native';

import { checkRideSafety } from './safety-alerts';
import { supabase } from './supabase';

/**
 * Localização do motorista com o app em segundo plano (tela apagada ou outro app aberto).
 * - No Android roda como "serviço em primeiro plano": aparece uma notificação fixa
 *   "VELO Driver online" enquanto o motorista estiver online. É exigência do Android.
 * - Não funciona no Expo Go (Android); precisa do app instalado (APK / development build).
 *   Nesse caso o app continua enviando a posição só com a tela aberta.
 */
export const LOCATION_TASK = 'velo-driver-location';

/** Destino da corrida em andamento (gravado pela tela do motorista) */
const DEST_KEY = 'velo.ride.dest';
type RideDest = { id: string; lat: number; lng: number; cash: boolean; warned?: boolean };

export function setRideDestination(d: Omit<RideDest, 'warned'> | null) {
  try {
    if (!d) return Storage.removeItemSync(DEST_KEY);
    const cur = Storage.getItemSync(DEST_KEY);
    const old: RideDest | null = cur ? JSON.parse(cur) : null;
    if (old?.id === d.id) return; // não reseta o aviso da mesma corrida
    Storage.setItemSync(DEST_KEY, JSON.stringify(d));
  } catch {
    // sem armazenamento: fica só o aviso do servidor
  }
}

/**
 * Economia de tráfego (plano gratuito): sem corrida, a posição só vai ao banco se o
 * motorista andou 60 m ou passou 60 s desde o último envio. Com corrida (indo buscar
 * ou levando o passageiro) vai sempre, para o mapa do passageiro e o taxímetro.
 */
const ACTIVE_KEY = 'velo.ride.active';
let lastSent: { at: number; lat: number; lng: number } | null = null;

export function setRideActive(active: boolean) {
  try {
    if (active) Storage.setItemSync(ACTIVE_KEY, '1');
    else Storage.removeItemSync(ACTIVE_KEY);
  } catch {
    // sem armazenamento: envia sempre (comportamento antigo)
  }
}

function shouldSend(lat: number, lng: number) {
  let active = true;
  try {
    active = Storage.getItemSync(ACTIVE_KEY) === '1';
  } catch {
    active = true;
  }
  if (active || !lastSent) return true;
  const moved = Math.hypot((lat - lastSent.lat) * 111000, (lng - lastSent.lng) * 111000 * Math.cos((lat * Math.PI) / 180));
  return moved >= 60 || Date.now() - lastSent.at >= 60000;
}

/** A ~400 m do destino: notificação que traz o motorista de volta do Waze/Maps para a VELO. */
async function warnNearDestination(lat: number, lng: number) {
  try {
    const raw = Storage.getItemSync(DEST_KEY);
    if (!raw) return;
    const d: RideDest = JSON.parse(raw);
    if (d.warned) return;
    const r = Math.PI / 180;
    const h =
      Math.sin(((d.lat - lat) * r) / 2) ** 2 +
      Math.cos(lat * r) * Math.cos(d.lat * r) * Math.sin(((d.lng - lng) * r) / 2) ** 2;
    if (12742 * Math.asin(Math.sqrt(h)) > 0.4) return;
    Storage.setItemSync(DEST_KEY, JSON.stringify({ ...d, warned: true }));
    await Notifications.scheduleNotificationAsync({
      content: {
        title: 'Chegando ao destino',
        body: `Toque para voltar à VELO e finalizar a corrida${d.cash ? ' (receber em dinheiro)' : ''}. Lembre o passageiro dos pertences.`,
        sound: 'velo_corrida.wav',
        data: { type: 'near_destination', ride_id: d.id },
      },
      trigger: { channelId: 'corridas' },
    });
  } catch {
    // aviso local é reforço; o servidor também avisa
  }
}

// Precisa ficar no escopo do módulo: o sistema chama esta tarefa mesmo com o app fechado na tela.
TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
  if (error || !data?.locations?.length) return;
  const last = data.locations[data.locations.length - 1];
  warnNearDestination(last.coords.latitude, last.coords.longitude);
  // P0 segurança (Pacote 32): velocidade e zonas de risco, mesmo com a tela apagada.
  // checkRideSafety só age com corrida ativa; sem corrida, devolve null na hora.
  checkRideSafety({
    lat: last.coords.latitude,
    lng: last.coords.longitude,
    speedMps: last.coords.speed ?? null,
  }).catch(() => {});
  if (!shouldSend(last.coords.latitude, last.coords.longitude)) return;
  lastSent = { at: Date.now(), lat: last.coords.latitude, lng: last.coords.longitude };
  try {
    await supabase.rpc('update_driver_location', {
      p_lat: last.coords.latitude,
      p_lng: last.coords.longitude,
    });
  } catch {
    // sem internet no momento: a próxima posição tenta de novo
  }
});

export type BackgroundResult = { ok: true } | { ok: false; reason: string };

export async function startBackgroundLocation(): Promise<BackgroundResult> {
  try {
    if (!(await TaskManager.isAvailableAsync())) {
      return { ok: false, reason: 'unavailable' };
    }
    const fg = await Location.requestForegroundPermissionsAsync();
    if (fg.status !== 'granted') return { ok: false, reason: 'foreground-denied' };
    const bg = await Location.requestBackgroundPermissionsAsync();
    if (bg.status !== 'granted') return { ok: false, reason: 'background-denied' };

    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) return { ok: true };

    await Location.startLocationUpdatesAsync(LOCATION_TASK, {
      accuracy: Location.Accuracy.High,
      timeInterval: 15000,
      distanceInterval: 30,
      pausesUpdatesAutomatically: false,
      activityType: Location.ActivityType.AutomotiveNavigation,
      showsBackgroundLocationIndicator: true,
      foregroundService: {
        notificationTitle: 'VELO Driver online',
        notificationBody: 'Você está recebendo corridas. Toque para abrir.',
        notificationColor: '#00CD95',
      },
    });
    return { ok: true };
  } catch (e) {
    // Expo Go no Android não tem serviço em primeiro plano
    return { ok: false, reason: Platform.OS === 'android' ? 'unavailable' : String(e) };
  }
}

export async function stopBackgroundLocation() {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)) {
      await Location.stopLocationUpdatesAsync(LOCATION_TASK);
    }
  } catch {
    // já estava parado
  }
}

export async function isBackgroundLocationRunning(): Promise<boolean> {
  try {
    return await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK);
  } catch {
    return false;
  }
}
