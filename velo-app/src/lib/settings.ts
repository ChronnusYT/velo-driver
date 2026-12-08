import * as Speech from 'expo-speech';
import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

/** Preferências do app (motorista e passageiro), guardadas só neste celular. */
export interface DriverSettings {
  /** voz da navegação e dos avisos */
  voice: boolean;
  voiceId: string | null;
  voiceRate: number;
  /** fala o valor e a distância quando chega uma corrida */
  announceOffers: boolean;
  /** vibra quando chega uma corrida */
  vibrate: boolean;
  /** visual do mapa */
  mapType: 'velo' | 'noite' | 'padrao' | 'satelite';
  /** mostra o trânsito (verde/amarelo/vermelho) no mapa */
  traffic: boolean;
  /** app aberto pelo botão "Abrir navegação" */
  navApp: 'waze' | 'google';
  /** o que fazer ao aceitar uma corrida: perguntar, GPS da VELO ou abrir Waze/Maps */
  onAccept: 'ask' | 'velo' | 'waze' | 'google';
  /** mapa de calor ligado ao ficar online */
  heatOnStart: boolean;
  /** passageiro: forma de pagamento já marcada ao pedir */
  defaultPayment: 'pix' | 'cash';
  /** motorista: cartões do painel de ganhos (arrasta para o lado), na ordem */
  earningsCards: EarningsCard[];
}

export type EarningsCard = 'today' | 'week' | 'avg' | 'rating' | 'giro';
export const EARNINGS_CARDS: { key: EarningsCard; title: string; subtitle: string }[] = [
  { key: 'today', title: 'Ganhos de hoje', subtitle: 'Valor líquido e corridas do dia' },
  { key: 'week', title: 'Ganhos da semana', subtitle: 'Desde segunda-feira' },
  { key: 'avg', title: 'Média por corrida', subtitle: 'Quanto cada corrida rendeu hoje' },
  { key: 'rating', title: 'Sua nota', subtitle: 'Avaliação dos passageiros' },
  { key: 'giro', title: 'Giro-Back', subtitle: 'Bônus de retorno da semana' },
];

const DEFAULTS: DriverSettings = {
  voice: true,
  voiceId: null,
  voiceRate: 1,
  announceOffers: true,
  vibrate: true,
  mapType: 'velo',
  traffic: false,
  navApp: 'waze',
  onAccept: 'ask',
  heatOnStart: false,
  defaultPayment: 'pix',
  earningsCards: ['today', 'week', 'avg', 'rating', 'giro'],
};

const KEY = 'velo.driver.settings.v1';
let current: DriverSettings = load();
const listeners = new Set<() => void>();

function load(): DriverSettings {
  try {
    const raw = Storage.getItemSync(KEY);
    const saved = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
    // satélite e trânsito eram do Google Maps; no MapLibre voltam ao padrão
    return { ...saved, mapType: saved.mapType === 'satelite' ? 'velo' : saved.mapType, traffic: false };
  } catch {
    return DEFAULTS;
  }
}

export function getSettings(): DriverSettings {
  return current;
}

export function updateSettings(patch: Partial<DriverSettings>) {
  current = { ...current, ...patch };
  try {
    Storage.setItemSync(KEY, JSON.stringify(current));
  } catch {
    // sem armazenamento: vale só até fechar o app
  }
  listeners.forEach((l) => l());
}

export function resetSettings() {
  updateSettings(DEFAULTS);
}

/** Hook: re-renderiza quando alguma configuração muda. */
export function useSettings(): DriverSettings {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => current,
  );
}

/** Fala com a voz e a velocidade escolhidas, sem empilhar falas. */
export function speak(text: string, opts: { force?: boolean } = {}) {
  const s = current;
  if (!s.voice && !opts.force) return;
  Speech.stop();
  Speech.speak(text, {
    language: 'pt-BR',
    rate: s.voiceRate,
    ...(s.voiceId ? { voice: s.voiceId } : {}),
  });
}
