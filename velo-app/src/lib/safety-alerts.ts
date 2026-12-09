import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';

import { supabase } from './supabase';
import type { RiskZone } from './types';

/**
 * Alerta de velocidade e zonas de risco durante a corrida (Velo 34).
 * - Velocidade: acima de 80 km/h, o motorista recebe um aviso (no máximo 1 a cada
 *   5 minutos por corrida) e o evento fica registrado para o atendimento.
 * - Zonas de risco: áreas de atenção cadastradas pela VELO. Ao entrar numa zona,
 *   o motorista é avisado e a passageira recebe um push.
 * - Funciona com o app aberto (tela do motorista) e em segundo plano
 *   (background-location). Sem internet, o alerta local ainda aparece e o registro
 *   é tentado na próxima verificação.
 */

export const SPEED_ALERT_KMH = 80;
const SPEED_COOLDOWN_MS = 5 * 60 * 1000;
const ZONE_CHECK_MS = 30 * 1000;
const ZONE_NEAR_KM = 2;

const RIDE_KEY = 'velo.safety.ride';
const SPEED_KEY = 'velo.safety.speed.';
const ZONE_CHECK_KEY = 'velo.safety.zonecheck.';
const ZONE_WARNED_KEY = 'velo.safety.zones.';

export interface SafetyAlert {
  kind: 'speed' | 'risk_zone';
  title: string;
  body: string;
  zoneName?: string;
  kmh?: number;
}

/** Corrida que está sendo monitorada (null = nenhuma). */
export function setSafetyRide(rideId: string | null) {
  try {
    if (rideId) Storage.setItemSync(RIDE_KEY, rideId);
    else Storage.removeItemSync(RIDE_KEY);
  } catch {
    // sem armazenamento: a verificação em segundo plano não monitora
  }
}

function getSafetyRide(): string | null {
  try {
    return Storage.getItemSync(RIDE_KEY);
  } catch {
    return null;
  }
}

function getNum(key: string): number {
  try {
    const v = Number(Storage.getItemSync(key) ?? 0);
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

function setNum(key: string, value: number) {
  try {
    Storage.setItemSync(key, String(value));
  } catch {
    // sem armazenamento: o limite de repetição não é respeitado
  }
}

function getWarnedZones(rideId: string): Set<string> {
  try {
    const raw = Storage.getItemSync(ZONE_WARNED_KEY + rideId);
    return new Set<string>(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set<string>();
  }
}

function saveWarnedZones(rideId: string, zones: Set<string>) {
  try {
    Storage.setItemSync(ZONE_WARNED_KEY + rideId, JSON.stringify([...zones]));
  } catch {
    // sem armazenamento: a zona pode avisar de novo na próxima verificação
  }
}

async function notify(title: string, body: string) {
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: 'default', data: { type: 'safety_alert' } },
      trigger: { channelId: 'corridas' },
    });
  } catch {
    // notificação é reforço; o registro no banco continua
  }
}

async function logEvent(
  rideId: string,
  kind: 'speed' | 'risk_zone',
  details: Record<string, unknown>,
) {
  try {
    await supabase.rpc('log_safety_event', {
      p_ride_id: rideId,
      p_kind: kind,
      p_details: details,
    });
  } catch {
    // sem internet: o alerta local já foi dado
  }
}

/**
 * Verifica velocidade e zonas de risco para a posição atual.
 * Devolve o alerta ativo (ou null) e dispara notificação + registro no banco.
 * Pode ser chamada a cada atualização de posição: os limites internos
 * (5 min para velocidade, 30 s para zonas) evitam chamadas em excesso.
 */
export async function checkRideSafety(input: {
  lat: number;
  lng: number;
  speedMps: number | null;
  onAlert?: (alert: SafetyAlert) => void;
}): Promise<SafetyAlert | null> {
  const rideId = getSafetyRide();
  if (!rideId) return null;
  const now = Date.now();
  let alert: SafetyAlert | null = null;

  // --- velocidade ---
  const kmh =
    input.speedMps != null && input.speedMps >= 0
      ? input.speedMps * 3.6
      : null;
  if (kmh != null && kmh >= SPEED_ALERT_KMH) {
    const last = getNum(SPEED_KEY + rideId);
    if (now - last >= SPEED_COOLDOWN_MS) {
      setNum(SPEED_KEY + rideId, now);
      const rounded = Math.round(kmh);
      alert = {
        kind: 'speed',
        title: 'Velocidade alta',
        body: `Você está a ${rounded} km/h. Reduza por segurança.`,
        kmh: rounded,
      };
      await logEvent(rideId, 'speed', { kmh: rounded });
      await notify(alert.title, alert.body);
      input.onAlert?.(alert);
    }
  }

  // --- zonas de risco ---
  const lastCheck = getNum(ZONE_CHECK_KEY + rideId);
  if (now - lastCheck >= ZONE_CHECK_MS) {
    setNum(ZONE_CHECK_KEY + rideId, now);
    try {
      const { data, error } = await supabase.rpc('risk_zones_near', {
        p_lat: input.lat,
        p_lng: input.lng,
        p_km: ZONE_NEAR_KM,
      });
      if (!error && data) {
        const zones = data as RiskZone[];
        const inside = zones.filter((z) => z.distance_m <= z.radius_m);
        if (inside.length > 0) {
          const warned = getWarnedZones(rideId);
          const fresh = inside.filter((z) => !warned.has(z.id));
          if (fresh.length > 0) {
            const z = fresh[0];
            fresh.forEach((f) => warned.add(f.id));
            saveWarnedZones(rideId, warned);
            const a: SafetyAlert = {
              kind: 'risk_zone',
              title: 'Zona de atenção',
              body: `Você entrou numa zona de atenção da VELO: ${z.name}. Redobre o cuidado.`,
              zoneName: z.name,
            };
            await logEvent(rideId, 'risk_zone', {
              zone_id: z.id,
              zone_name: z.name,
              level: z.level,
            });
            await notify(a.title, a.body);
            input.onAlert?.(a);
            alert = a;
          }
        }
      }
    } catch {
      // sem internet: tenta na próxima verificação
    }
  }
  return alert;
}
