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
  mapType: 'velo' | 'noite' | 'padrao';
  /** app aberto pelo botão "Abrir navegação" */
  navApp: 'waze' | 'google';
  /** o que fazer ao aceitar uma corrida: perguntar, GPS da VELO ou abrir Waze/Maps */
  onAccept: 'ask' | 'velo' | 'waze' | 'google';
  /** mapa de calor ligado ao ficar online */
  heatOnStart: boolean;
  /** passageiro: forma de pagamento já marcada ao pedir */
  defaultPayment: 'pix' | 'cash';
  /** PIN de segurança da corrida: quando ligado, o motorista precisa do
   *  código de 4 dígitos para iniciar a corrida. Desligado por padrão.
   *  ATENÇÃO (Pacote 35): nesta versão o servidor (Velo 32) ainda gera o
   *  código e exige ele no embarque — a opção de viajar sem código depende
   *  de uma mudança no servidor (Velo 36, SQL, fora deste pacote). */
  pinSeguranca: boolean;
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
  navApp: 'waze',
  onAccept: 'ask',
  heatOnStart: false,
  defaultPayment: 'pix',
  pinSeguranca: false,
  earningsCards: ['today', 'week', 'avg', 'rating', 'giro'],
};

const KEY = 'velo.driver.settings.v1';
let current: DriverSettings = load();
const listeners = new Set<() => void>();

function load(): DriverSettings {
  try {
    const raw = Storage.getItemSync(KEY);
    const saved = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
    // 'satelite' era do Google Maps; no MapLibre volta ao padrão
    return { ...saved, mapType: saved.mapType === 'satelite' ? 'velo' : saved.mapType };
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
