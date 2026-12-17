import Storage from 'expo-sqlite/kv-store';
import { Alert } from 'react-native';

import { PACOTE } from './app-version';

/**
 * Pacote 60 — registro de falha. Quando um erro de JavaScript fecha o app,
 * a mensagem é gravada na hora (gravação síncrona, antes de o app morrer).
 * Na próxima abertura o app mostra o erro numa janela, para o usuário
 * mandar o print — antes, o app "fechava sozinho" sem deixar rastro.
 */
const KEY = 'velo.lastCrash.v1';

type Crash = { msg: string; stack: string; fatal: boolean; at: string; pacote: number };

type GlobalHandler = (error: unknown, isFatal?: boolean) => void;
type ErrorUtilsLike = { getGlobalHandler(): GlobalHandler; setGlobalHandler(h: GlobalHandler): void };

let installed = false;

export function installCrashLog() {
  if (installed) return;
  installed = true;
  const EU = (globalThis as unknown as { ErrorUtils?: ErrorUtilsLike }).ErrorUtils;
  if (!EU) return;
  const previous = EU.getGlobalHandler();
  EU.setGlobalHandler((error, isFatal) => {
    if (isFatal) {
      try {
        const e = error instanceof Error ? error : new Error(String(error));
        const crash: Crash = {
          msg: e.message.slice(0, 300),
          stack: (e.stack ?? '').split('\n').slice(0, 6).join('\n').slice(0, 800),
          fatal: true,
          at: new Date().toISOString(),
          pacote: PACOTE,
        };
        Storage.setItemSync(KEY, JSON.stringify(crash));
      } catch {
        // gravar o erro nunca pode causar outro erro
      }
    }
    previous(error, isFatal);
  });
}

/** Mostra (uma vez) o erro que fechou o app na última vez. */
export function showLastCrash() {
  let raw: string | null = null;
  try {
    raw = Storage.getItemSync(KEY);
  } catch {
    return;
  }
  if (!raw) return;
  try {
    Storage.removeItemSync(KEY);
  } catch {
    // segue: no pior caso mostra de novo na próxima abertura
  }
  let c: Crash | null = null;
  try {
    c = JSON.parse(raw) as Crash;
  } catch {
    return;
  }
  if (!c) return;
  const when = new Date(c.at);
  const hora = Number.isNaN(when.getTime())
    ? ''
    : ` em ${when.toLocaleDateString('pt-BR')} às ${when.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
  Alert.alert(
    'O app fechou por um erro',
    `Tire um print desta mensagem e mande para o suporte.\n\nPacote ${c.pacote}${hora}\n\n${c.msg}\n\n${c.stack}`,
  );
}
