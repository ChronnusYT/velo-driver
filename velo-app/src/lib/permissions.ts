import Storage from 'expo-sqlite/kv-store';

/** Tela de permissões (Pacote 40): já foi mostrada neste aparelho? */
export const PERMS_DONE_KEY = 'velo.permissoes.v1';

export function permissionsDone(): boolean {
  try {
    return Storage.getItemSync(PERMS_DONE_KEY) === '1';
  } catch {
    return true; // sem armazenamento: não prende ninguém na tela de permissões
  }
}

export function markPermissionsDone() {
  try {
    Storage.setItemSync(PERMS_DONE_KEY, '1');
  } catch {
    // sem armazenamento: segue mesmo assim
  }
}
