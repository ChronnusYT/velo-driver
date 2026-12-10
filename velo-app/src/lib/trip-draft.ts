import Storage from 'expo-sqlite/kv-store';
import { useSyncExternalStore } from 'react';

import type { Place } from './types';

/**
 * Viagem em montagem: embarque, paradas (até 2) e destino. A tela "Planeje sua
 * viagem" preenche e a tela do passageiro lê. Também guarda casa, trabalho e recentes.
 */
export interface TripDraft {
  origin: Place | null;
  stops: Place[];
  destination: Place | null;
  /** muda a cada viagem confirmada na tela de planejamento */
  version: number;
}

let draft: TripDraft = { origin: null, stops: [], destination: null, version: 0 };
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function setTripDraft(next: Partial<TripDraft>) {
  draft = { ...draft, ...next, version: draft.version + 1 };
  emit();
}
export function clearTripDraft() {
  draft = { origin: draft.origin, stops: [], destination: null, version: draft.version + 1 };
  emit();
}
export function useTripDraft(): TripDraft {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => draft,
  );
}

/* ---------- locais salvos e recentes (ficam só no celular) ---------- */
const SAVED_KEY = 'velo.places.saved';
const RECENT_KEY = 'velo.places.recent';

export interface SavedPlaces {
  home?: Place;
  work?: Place;
}

function read<T>(key: string, fallback: T): T {
  try {
    const v = Storage.getItemSync(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}
function write(key: string, value: unknown) {
  try {
    Storage.setItemSync(key, JSON.stringify(value));
  } catch {
    // sem armazenamento: segue sem salvar
  }
}

export const getSavedPlaces = () => read<SavedPlaces>(SAVED_KEY, {});
export function savePlace(kind: 'home' | 'work', place: Place) {
  write(SAVED_KEY, { ...getSavedPlaces(), [kind]: place });
}
export const getRecentPlaces = () => read<Place[]>(RECENT_KEY, []);
export function addRecentPlace(place: Place) {
  const same = (a: Place) => Math.abs(a.lat - place.lat) < 0.0005 && Math.abs(a.lng - place.lng) < 0.0005;
  write(RECENT_KEY, [place, ...getRecentPlaces().filter((p) => !same(p))].slice(0, 8));
}

/** Distância em linha reta (km), para mostrar ao lado das sugestões. */
export function kmBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
export const kmLabel = (km: number) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toFixed(1).replace('.', ',')} km`);

/* ---------- área atendida (Pacote 36) ---------- */

/**
 * Limite de viagem da VELO: 150 km (o mesmo teto do `request_ride` no
 * servidor). É a distância em linha reta entre embarque e destino — o
 * servidor continua sendo a autoridade final (a rota pelas ruas pode ser
 * maior que a linha reta), mas o app não pode mostrar preço de uma viagem
 * que já sabe que está fora da área: Mossoró → Natal tem ~247 km em linha
 * reta e aparecia com preço de R$ 710 antes de ser bloqueada.
 */
export const MAX_TRIP_KM = 150;

/** true quando o destino está dentro da área atendida a partir da origem. */
export function isWithinServiceArea(
  origin: { lat: number; lng: number },
  destination: { lat: number; lng: number },
) {
  return kmBetween(origin, destination) <= MAX_TRIP_KM;
}
