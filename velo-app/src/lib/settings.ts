import * as Speech from 'expo-speech';
import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

/** Estilo do mapa escolhido na Configuração. */
export type MapType = 'auto' | 'velo' | 'noite' | 'padrao';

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
  /** visual do mapa: 'auto' = claro de dia e noturno das 18h às 6h */
  mapType: MapType;
  /** controle interno: já migrou o mapa para o modo automático (Pacote 37) */
  mapAutoV37?: boolean;
  /** app aberto pelo botão "Abrir navegação" */
  navApp: 'waze' | 'google';
  /** o que fazer ao aceitar uma corrida: perguntar, GPS da VELO ou abrir Waze/Maps */
  onAccept: 'ask' | 'velo' | 'waze' | 'google';
  /** mapa de calor ligado ao ficar online */
  heatOnStart: boolean;
  /** passageiro: forma de pagamento já marcada ao pedir */
  defaultPayment: 'pix' | 'cash' | 'card';
  /** PIN de segurança da corrida: quando ligado, o motorista precisa do
   *  código de 4 dígitos para iniciar a corrida. Desligado por padrão.
   *  ATENÇÃO (Pacote 35): nesta versão o servidor (Velo 32) ainda gera o
   *  código e exige ele no embarque — a opção de viajar sem código depende
   *  de uma mudança no servidor (Velo 36, SQL, fora deste pacote). */
  pinSeguranca: boolean;
  /** motorista: cartões do painel de ganhos (arrasta para o lado), na ordem */
  earningsCards: EarningsCard[];
  /** Pacote 40: esconder valores de ganhos na tela (botão de olho) */
  hideMoney: boolean;
  /** Pacote 42: metas de rentabilidade para o selo da oferta (centavos) */
  profitKmCents: number;
  profitHourCents: number;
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
  mapType: 'auto',
  mapAutoV37: true,
  navApp: 'waze',
  onAccept: 'ask',
  heatOnStart: false,
  defaultPayment: 'pix',
  pinSeguranca: false,
  earningsCards: ['today', 'week', 'avg', 'rating', 'giro'],
  hideMoney: false,
  profitKmCents: 200,
  profitHourCents: 3000,
};

const KEY = 'velo.driver.settings.v1';
let current: DriverSettings = load();
const listeners = new Set<() => void>();

function load(): DriverSettings {
  try {
    const raw = Storage.getItemSync(KEY);
    const saved = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
    // 'satelite' era do Google Maps; no MapLibre volta ao padrão.
    // Pacote 37: quem estava no claro padrão passa para o Automático (uma vez só);
    // quem escolheu Noite ou Colorido continua com a escolha.
    const legacy = saved.mapType === 'satelite' || (saved.mapType === 'velo' && !saved.mapAutoV37);
    return { ...saved, mapType: legacy ? 'auto' : saved.mapType, mapAutoV37: true };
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

/** Visual do mapa a usar agora: no modo automático, noturno das 18h às 6h. */
export function resolveMapLook(type: DriverSettings['mapType'], now = new Date()): 'velo' | 'noite' | 'padrao' {
  if (type !== 'auto') return type;
  const h = now.getHours();
  return h >= 18 || h < 6 ? 'noite' : 'velo';
}
