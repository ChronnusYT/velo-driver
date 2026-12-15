import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

import { supabase } from './supabase';
import type { Place } from './types';

export async function getCurrentPosition(): Promise<{ lat: number; lng: number }> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Permita o acesso à localização para usar o Velo.');
  }
  // Pacote 43: no máximo 10 s; se o GPS não responder, usa a última posição conhecida
  try {
    const pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 10000, 'GPS_LENTO');
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    const old = await Location.getLastKnownPositionAsync({ maxAge: 30 * 60 * 1000 }).catch(() => null);
    if (old) return { lat: old.coords.latitude, lng: old.coords.longitude };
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

function km(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLng = (b.lng - a.lng) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

/** Raio da busca: a VELO atende viagens de até 150 km (com folga). */
const SEARCH_RADIUS_KM = 180;

/**
 * Busca endereços pela Edge Function (chave da API fica no servidor).
 * Pacote 37: manda a posição do aparelho para o servidor procurar primeiro
 * na região de quem está buscando (estado/cidade), e aqui no app ainda
 * ordena pelo mais perto e descarta o que estiver fora da área atendida.
 */
export async function searchPlaces(q: string, near?: { lat: number; lng: number } | null): Promise<Place[]> {
  if (q.trim().length < 3) return [];
  const here = near ?? (await nearHint());
  const { data, error } = await supabase.functions.invoke<{ results: Place[] }>('geocode', {
    body: here ? { q, near: here } : { q },
  });
  if (error) throw error;
  const results = data?.results ?? [];
  if (!here) return results;
  const withKm = results.map((p) => ({ p, d: km(here, p) })).sort((a, b) => a.d - b.d);
  const local = withKm.filter((x) => x.d <= SEARCH_RADIUS_KM);
  // se nada caiu na região, mostra o que veio (ordenado) para não deixar a busca vazia
  return (local.length ? local : withKm).map((x) => x.p);
}

export async function reverseGeocode(lat: number, lng: number): Promise<string> {
  try {
    const { data } = await supabase.functions.invoke<{ address: string }>('geocode', {
      body: { lat, lng },
    });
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
