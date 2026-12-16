import * as Device from 'expo-device';
import Storage from 'expo-sqlite/kv-store';
import { Platform } from 'react-native';

import { supabase } from './supabase';

/**
 * Identificador deste aparelho (Pacote 44 — trava antifraude Velo 42).
 * É um código aleatório guardado só neste celular: não é o número de série
 * nem dado pessoal. Serve para o servidor perceber quando o passageiro e o
 * motorista estão no mesmo aparelho (chamada falsa) e muitas contas no
 * mesmo celular. Sem o SQL Velo 42 aplicado, o registro falha em silêncio
 * e o app segue normal.
 */
const KEY = 'velo.device.id.v1';
let cached: string | null = null;

export function getDeviceId(): string {
  if (cached) return cached;
  try {
    const saved = Storage.getItemSync(KEY);
    if (saved && saved.length >= 8) {
      cached = saved;
      return saved;
    }
  } catch {
    // sem armazenamento: gera um código válido só para esta sessão
  }
  const id =
    'dev-' +
    Date.now().toString(36) +
    '-' +
    Math.random().toString(36).slice(2, 10) +
    Math.random().toString(36).slice(2, 10);
  cached = id;
  try {
    Storage.setItemSync(KEY, id);
  } catch {
    // idem: vale até fechar o app
  }
  return id;
}

let registeredFor: string | null = null;

/** Registra o aparelho na conta logada (uma vez por conta/sessão). */
export async function registerDevice(userId: string): Promise<void> {
  if (registeredFor === userId) return;
  registeredFor = userId;
  try {
    await supabase.rpc('register_device', {
      p_device_id: getDeviceId(),
      p_platform: Platform.OS,
      p_model: Device.modelName ?? null,
    });
  } catch {
    // servidor sem o Velo 42 ou sem rede: tenta de novo no próximo login
    registeredFor = null;
  }
}
