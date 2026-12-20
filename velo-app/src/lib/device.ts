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
/** Pacote 62 (B18): último erro do registro do aparelho (null = registrado). */
let lastRegisterError: string | null = null;
export function deviceRegisterError(): string | null {
  return lastRegisterError;
}

export async function registerDevice(userId: string): Promise<void> {
  if (registeredFor === userId) return;
  registeredFor = userId;
  // Pacote 62 (B18): o supabase-js devolve o erro em { error } (não lança),
  // então o catch antigo nunca via nada: o erro sumia e o app não tentava
  // de novo. Agora o erro fica registrado, aparece no log e o registro é
  // tentado de novo na próxima carga do perfil.
  try {
    const { error } = await supabase.rpc('register_device', {
      p_device_id: getDeviceId(),
      p_platform: Platform.OS,
      p_model: Device.modelName ?? null,
    });
    if (error) {
      registeredFor = null;
      lastRegisterError = error.message;
      console.warn('[VELO] registro do aparelho falhou:', error.message);
    } else {
      lastRegisterError = null;
    }
  } catch (e) {
    registeredFor = null;
    lastRegisterError = e instanceof Error ? e.message : 'sem conexão';
    console.warn('[VELO] registro do aparelho falhou:', lastRegisterError);
  }
}
