import * as Notifications from 'expo-notifications';
import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';

import { supabase } from './supabase';

/**
 * Lembretes de manutenção do motorista (Pacote 37): troca de óleo, calibragem
 * dos pneus, revisão etc. Um aviso por dia, no horário escolhido. Tudo fica
 * só neste celular (sem servidor). A quilometragem desde o último serviço vem
 * das corridas concluídas no app.
 */
export type MaintKey = 'oleo' | 'pneus' | 'revisao' | 'freios' | 'filtro';

export interface MaintItem {
  key: MaintKey;
  label: string;
  tip: string;
  everyDays: number;
  everyKm: number | null;
}

export const MAINT_ITEMS: MaintItem[] = [
  { key: 'pneus', label: 'Calibrar os pneus', tip: 'Pneu calibrado gasta menos combustível e freia melhor.', everyDays: 15, everyKm: null },
  { key: 'oleo', label: 'Trocar o óleo', tip: 'Confira o nível do óleo e a data da última troca.', everyDays: 180, everyKm: 5000 },
  { key: 'filtro', label: 'Trocar o filtro de ar', tip: 'Filtro sujo aumenta o consumo.', everyDays: 365, everyKm: 10000 },
  { key: 'freios', label: 'Revisar os freios', tip: 'Ruído ou pedal mole? Leve para revisar.', everyDays: 180, everyKm: 10000 },
  { key: 'revisao', label: 'Fazer a revisão geral', tip: 'Suspensão, luzes, correias e fluidos.', everyDays: 180, everyKm: 10000 },
];

export interface MaintState {
  enabled: boolean;
  hour: number;
  done: Partial<Record<MaintKey, string>>; // data (ISO) do último serviço
}

const KEY = 'velo.maintenance.v1';
const CHANNEL = 'lembretes';
const ID_PREFIX = 'velo-manut-';
const DEFAULTS: MaintState = { enabled: true, hour: 8, done: {} };

export function getMaintenance(): MaintState {
  try {
    const raw = Storage.getItemSync(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

export function saveMaintenance(next: MaintState) {
  try {
    Storage.setItemSync(KEY, JSON.stringify(next));
  } catch {
    // sem armazenamento: vale só até fechar o app
  }
}

export interface MaintStatus extends MaintItem {
  lastDate: string | null;
  daysSince: number | null;
  kmSince: number | null;
  /** 0 = em dia, 1 = chegando, 2 = vencido/sem registro */
  level: 0 | 1 | 2;
}

const DAY = 24 * 60 * 60 * 1000;

/** Km rodados em corridas concluídas desde uma data (aproximação do hodômetro). */
async function kmSince(uid: string, iso: string): Promise<number | null> {
  const { data, error } = await supabase
    .from('rides')
    .select('distance_km')
    .eq('driver_id', uid)
    .eq('status', 'completed')
    .gte('completed_at', iso);
  if (error) return null;
  return (data ?? []).reduce((s, r) => s + Number((r as { distance_km: number }).distance_km ?? 0), 0);
}

export async function maintenanceStatus(uid: string | undefined, state = getMaintenance()): Promise<MaintStatus[]> {
  const now = Date.now();
  return Promise.all(
    MAINT_ITEMS.map(async (it) => {
      const last = state.done[it.key] ?? null;
      const daysSince = last ? Math.floor((now - new Date(last).getTime()) / DAY) : null;
      const km = last && it.everyKm && uid ? await kmSince(uid, last) : null;
      let level: 0 | 1 | 2 = 2;
      if (last) {
        const byDays = daysSince! / it.everyDays;
        const byKm = km != null && it.everyKm ? km / it.everyKm : 0;
        const ratio = Math.max(byDays, byKm);
        level = ratio >= 1 ? 2 : ratio >= 0.8 ? 1 : 0;
      }
      return { ...it, lastDate: last, daysSince, kmSince: km, level };
    }),
  );
}

async function ensureChannel() {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL, {
    name: 'Lembretes de manutenção',
    description: 'Óleo, pneus e revisão do veículo, uma vez por dia',
    // eslint-disable-next-line import/namespace -- enum existe (TS confirma); falso positivo do plugin import
    importance: Notifications.AndroidImportance.DEFAULT,
    lightColor: '#17D386',
  });
}

/**
 * Reagenda os próximos 7 avisos (um por dia, no horário escolhido). O texto
 * de cada dia fala do item mais atrasado, revezando quando há vários.
 * Chamado ao abrir o app do motorista e ao mudar a configuração.
 */
export async function scheduleMaintenanceReminders(uid: string | undefined) {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    await Promise.all(
      all.filter((n) => n.identifier.startsWith(ID_PREFIX)).map((n) => Notifications.cancelScheduledNotificationAsync(n.identifier)),
    );
    const state = getMaintenance();
    if (!state.enabled) return;
    const perm = await Notifications.getPermissionsAsync();
    if (perm.status !== 'granted') return;
    await ensureChannel();

    const status = await maintenanceStatus(uid, state);
    const due = status.filter((s) => s.level > 0).sort((a, b) => b.level - a.level);
    const pool = due.length ? due : status; // nada vencido: dica preventiva
    const now = new Date();
    for (let i = 0; i < 7; i++) {
      const at = new Date(now);
      at.setDate(now.getDate() + i);
      at.setHours(state.hour, 0, 0, 0);
      if (at.getTime() <= now.getTime() + 60 * 1000) continue;
      const it = pool[i % pool.length];
      const title = it.level === 2 && it.lastDate ? `${it.label}: está na hora` : it.level === 2 ? `${it.label}: quando foi a última vez?` : it.level === 1 ? `${it.label}: está chegando a hora` : `Dica do dia: ${it.label.toLowerCase()}`;
      await Notifications.scheduleNotificationAsync({
        identifier: `${ID_PREFIX}${i}`,
        content: { title, body: `${it.tip} Marque em Menu › Lembretes de manutenção quando fizer.`, data: { type: 'maintenance' } },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: at,
          channelId: CHANNEL,
        },
      });
    }
  } catch {
    // lembrete é conveniência: falha aqui nunca atrapalha o app
  }
}
