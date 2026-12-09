import { errorMessage, supabase } from './supabase';

/**
 * Código de verificação por viagem (Velo 32).
 * - A passageira vê um código de 4 dígitos no app.
 * - O motorista só consegue iniciar a corrida informando esse código.
 * - Sem o código, a corrida não sai de "aguardando embarque" para "em viagem".
 */

/** Deixa só os dígitos, no máximo 4. */
export function normalizeRideCode(code: string): string {
  return code.replace(/\D/g, '').slice(0, 4);
}

export type StartRideResult =
  | { ok: true }
  | { ok: false; message: string; pause?: boolean };

/** Inicia a corrida com o código da passageira (RPC start_ride_with_code). */
export async function startRideWithCode(
  rideId: string,
  code: string,
): Promise<StartRideResult> {
  const clean = normalizeRideCode(code);
  if (clean.length !== 4) {
    return { ok: false, message: 'Informe o código de 4 dígitos.' };
  }
  const { error } = await supabase.rpc('start_ride_with_code', {
    p_ride_id: rideId,
    p_code: clean,
  });
  if (!error) return { ok: true };
  const msg = errorMessage(error);
  // O banco marca os erros com prefixo para o app traduzir sem expor detalhes.
  if (msg.includes('CODIGO_PAUSA')) {
    return {
      ok: false,
      pause: true,
      message: 'Muitas tentativas. Confira o código com a passageira e tente de novo em 1 minuto.',
    };
  }
  if (msg.includes('CODIGO_INVALIDO')) {
    return { ok: false, message: 'Código incorreto. Confira com a passageira.' };
  }
  return { ok: false, message: msg };
}
