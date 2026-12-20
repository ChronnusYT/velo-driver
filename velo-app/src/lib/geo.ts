import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

import { supabase } from './supabase';
import type { Place } from './types';

/** Pacote 62: erro de permissão negada (a tela oferece abrir os Ajustes) */
export const PERM_DENIED_MSG = 'Permita o acesso à localização para usar o Velo.';

/** `ageMs` vem quando é a última posição conhecida (GPS não respondeu a tempo). */
export async function getCurrentPosition(): Promise<{ lat: number; lng: number; ageMs?: number }> {
  // Pacote 60: o pedido de permissão pode ficar preso (outro pedido de
  // permissão aberto ao mesmo tempo no Android); depois de 8 s lê o status.
  const { status } = await withTimeout(Location.requestForegroundPermissionsAsync(), 8000, 'PERM_LENTA').catch(
    () => Location.getForegroundPermissionsAsync(),
  );
  if (status !== 'granted') {
    throw new Error(PERM_DENIED_MSG);
  }
  // Pacote 43: no máximo 10 s; se o GPS não responder, usa a última posição conhecida
  try {
    const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 10000, 'GPS_LENTO');
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    const old = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }).catch(() => null);
    if (old) return { lat: old.coords.latitude, lng: old.coords.longitude, ageMs: Math.max(0, Date.now() - old.timestamp) };
    throw new Error('Não achamos sua localização. Confira se o GPS está ligado e tente num lugar aberto.');
  }
}

/**
 * Pacote 43: limite de tempo para qualquer espera (GPS, banco). Sem isto, um
 * GPS sem sinal ou uma internet ruim deixavam o "Ficar online" girando para sempre.
 */
export function withTimeout<T>(p: PromiseLike<T>, ms: number, message = 'TIMEOUT'): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(message)), ms);
    Promise.resolve(p).then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

/**
 * Posição rápida para ficar online (Pacote 43):
 * 1) última posição do aparelho com até 2 min → resposta imediata;
 * 2) senão, GPS com precisão equilibrada, no máximo `timeoutMs`;
 * 3) se o GPS não responder, usa a última posição de até 30 min.
 * O rastreio contínuo (watchPosition) corrige a posição logo em seguida.
 */
export async function getQuickPosition(timeoutMs = 6000): Promise<{ lat: number; lng: number }> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') throw new Error('Permita o acesso à localização para usar o Velo.');
  const recent = await Location.getLastKnownPositionAsync({ maxAge: 2 * 60 * 1000 }).catch(() => null);
  if (recent) return { lat: recent.coords.latitude, lng: recent.coords.longitude };
  try {
    const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }), timeoutMs, 'GPS_LENTO');
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    const old = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }).catch(() => null);
    if (old) return { lat: old.coords.latitude, lng: old.coords.longitude };
    throw new Error('GPS_SEM_SINAL');
  }
}

/** Última posição conhecida do aparelho (rápida, sem ligar o GPS de novo). */
async function nearHint(): Promise<{ lat: number; lng: number } | null> {
  try {
    const { status } = await Location.getForegroundPermissionsAsync();
    if (status !== 'granted') return null;
    const last = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 });
    return last ? { lat: last.coords.latitude, lng: last.coords.longitude } : null;
  } catch {
    return null;
  }
}


/**
 * Busca endereços pela Edge Function (chave da API fica no servidor).
 * Pacote 51: a posição é só viés de relevância no servidor. O app NÃO
 * reordena por distância nem descarta resultado longe: quem digita outra
 * cidade (Natal, Fortaleza, João Pessoa) precisa ver aquela cidade, não
 * uma rua homônima perto de casa.
 */
export async function searchPlaces(q: string, near?: { lat: number; lng: number } | null): Promise<Place[]> {
  if (q.trim().length < 3) return [];
  const here = near ?? (await nearHint());
  const { data, error } = await supabase.functions.invoke<{ results: Place[] }>('geocode', {
    body: here ? { q, near: here } : { q },
  });
  if (error) throw error;
  return data?.results ?? [];
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    // Pacote 60: no máximo 8 s. Sem limite, um serviço de endereço lento
    // segurava o embarque ("obtendo sua localização…" para sempre).
    const { data } = await withTimeout(
      supabase.functions.invoke<{ address: string }>('geocode', { body: { lat, lng } }),
      8000,
      'ENDERECO_LENTO',
    );
    return data?.address ?? '';
  } catch {
    return '';
  }
}

/** Abre a navegação no Waze (se instalado) ou no Google Maps. */
export async function openNavigation(lat: number, lng: number, prefer: 'waze' | 'google' = 'waze') {
  const waze = `waze://?ll=${lat},${lng}&navigate=yes`;
  const gmaps =
    Platform.OS === 'ios'
      ? `comgooglemaps://?daddr=${lat},${lng}&directionsmode=driving`
      : `google.navigation:q=${lat},${lng}`;
  const web = `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  for (const url of prefer === 'google' ? [gmaps, waze] : [waze, gmaps]) {
    try {
      if (await Linking.canOpenURL(url)) return Linking.openURL(url);
    } catch {
      // tenta o próximo
    }
  }
  return Linking.openURL(web);
}

export function callPhone(phone: string | null | undefined) {
  if (phone) Linking.openURL(`tel:${phone.replace(/\D/g, '')}`);
}
