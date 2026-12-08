import * as Location from 'expo-location';
import { Linking, Platform } from 'react-native';

import { supabase } from './supabase';
import type { Place } from './types';

export async function getCurrentPosition(): Promise<{ lat: number; lng: number }> {
  const { status } = await Location.requestForegroundPermissionsAsync();
  if (status !== 'granted') {
    throw new Error('Permita o acesso à localização para usar o Velo.');
  }
  const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
  return { lat: pos.coords.latitude, lng: pos.coords.longitude };
}

/** Busca endereços pela Edge Function (chave da API fica no servidor). */
export async function searchPlaces(q: string): Promise<Place[]> {
  if (q.trim().length < 3) return [];
  const { data, error } = await supabase.functions.invoke<{ results: Place[] }>('geocode', {
    body: { q },
  });
  if (error) throw error;
  return data?.results ?? [];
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
