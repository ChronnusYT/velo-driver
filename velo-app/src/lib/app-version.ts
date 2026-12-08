/**
 * Versão mostrada no app.
 * - VERSAO (1.0.0) é a versão do Android: só muda quando sai APK novo. Se mudasse a cada
 *   atualização automática, o celular deixaria de receber atualizações sem reinstalar.
 * - PACOTE sobe a cada atualização enviada (eas update). É o número para conferir se chegou.
 */
import Constants from 'expo-constants';

export const PACOTE = 29;
export const VERSAO = Constants.expoConfig?.version ?? '1.0.0';

type UpdatesModule = typeof import('expo-updates');
function updates(): UpdatesModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    return require('expo-updates') as UpdatesModule;
  } catch {
    return null;
  }
}

/** Data da atualização em uso (null = versão que veio no APK). */
export function updateInfo(): { date: Date | null; channel: string | null } {
  const U = updates();
  if (!U || !U.isEnabled || U.isEmbeddedLaunch) return { date: null, channel: U?.channel ?? null };
  return { date: U.createdAt ?? null, channel: U.channel ?? null };
}

/**
 * Procura atualização e baixa. NÃO reinicia na hora: no Android o reinício imediato
 * (reloadAsync) pode deixar a tela branca. A atualização baixada entra quando o app
 * for fechado e aberto de novo.
 */
export async function applyUpdateNow(): Promise<'atualizado' | 'baixado' | 'indisponivel' | string> {
  const U = updates();
  if (!U || !U.isEnabled || __DEV__) return 'indisponivel';
  try {
    const check = await U.checkForUpdateAsync();
    if (!check.isAvailable) return 'atualizado';
    await U.fetchUpdateAsync();
    return 'baixado';
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
