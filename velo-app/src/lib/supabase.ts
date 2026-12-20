import 'expo-sqlite/localStorage/install';
import { createClient } from '@supabase/supabase-js';
import { AppState } from 'react-native';

// Valores de reserva: o "eas update" nem sempre recebe o .env, e sem eles o app
// travava ao abrir (tela branca) e o celular voltava para a versão do APK.
// A chave "publishable" é pública por natureza (a segurança é feita pelo RLS no banco).
const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL || 'https://cbltbesetfejymhkjkmz.supabase.co';
const supabaseKey =
  process.env.EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY || 'sb_publishable_Sz4tD_Bk-YXCPE9OeUD6Mw_Ke5-sgyo';

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Configure EXPO_PUBLIC_SUPABASE_URL e EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY no arquivo .env (veja .env.example)'
  );
}

export const supabase = createClient(supabaseUrl, supabaseKey, {
  auth: {
    storage: localStorage,
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: false,
  },
});

// Renova o token só com o app em primeiro plano
AppState.addEventListener('change', (state) => {
  if (state === 'active') supabase.auth.startAutoRefresh();
  else supabase.auth.stopAutoRefresh();
});

/** Converte erros do Supabase/Postgres em mensagem legível. */
export function errorMessage(e: unknown): string {
  if (e && typeof e === 'object' && 'message' in e) {
    return String((e as { message: unknown }).message);
  }
  return 'Erro inesperado. Tente novamente.';
}

/**
 * Pacote 62 (B13): espera uma chamada do Supabase sem nunca lançar exceção.
 * Falha de rede vira `{ data: null, error }`, então o código que vem depois
 * (desligar o "carregando", mostrar o erro) sempre roda — antes, uma
 * exceção deixava o botão girando para sempre.
 */
export async function settle<T extends { error: unknown }>(
  p: PromiseLike<T>,
): Promise<T | { data: null; error: { message: string } }> {
  try {
    return await p;
  } catch (e) {
    const msg = errorMessage(e);
    return {
      data: null,
      error: { message: msg === 'Erro inesperado. Tente novamente.' ? 'Sem conexão com o servidor. Confira a internet e tente de novo.' : msg },
    };
  }
}
