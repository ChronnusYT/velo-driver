import type { PaymentMethod, RideStatus } from './types';

export function money(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

export const statusLabel: Record<RideStatus, string> = {
  requested: 'Procurando motorista',
  accepted: 'Motorista confirmado',
  arriving: 'Motorista a caminho',
  in_progress: 'Em viagem',
  completed: 'Concluída',
  cancelled: 'Cancelada',
};

export const paymentLabel: Record<PaymentMethod, string> = {
  cash: 'Dinheiro',
  pix: 'Pix',
};

export function dateTime(iso: string): string {
  return new Date(iso).toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

/** Encurta "Rua X, 123, Bairro, Natal, RN, 59000, Brasil" para as 2 primeiras partes. */
export function shortAddress(address: string): string {
  if (!address) return 'Local no mapa';
  return address.split(',').slice(0, 2).join(',').trim();
}

/** "2026-12-07" → "07/12" (sem fuso: a data vem pronta do banco). */
export function dayMonth(isoDate: string): string {
  const [, m, d] = isoDate.slice(0, 10).split('-');
  return `${d}/${m}`;
}

/** Segunda-feira "2026-12-07" → "07/12 a 13/12". */
export function weekRange(weekStart: string): string {
  const [y, m, d] = weekStart.slice(0, 10).split('-').map(Number);
  const end = new Date(Date.UTC(y, m - 1, d + 6));
  const e = `${String(end.getUTCDate()).padStart(2, '0')}/${String(end.getUTCMonth() + 1).padStart(2, '0')}`;
  return `${dayMonth(weekStart)} a ${e}`;
}

/** Mascara telefone no app: "(84) 9****-**00". Sem telefone, devolve ''. */
export function maskPhone(phone: string | null | undefined): string {
  if (!phone) return '';
  const d = phone.replace(/\D/g, '');
  const dd = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  if (dd.length < 10) return 'Oculto';
  return `(${dd.slice(0, 2)}) ${dd.slice(2, 3)}****-**${dd.slice(-2)}`;
}

/** Mascara chave Pix na tela: celular e CPF mostram só o fim; e-mail mostra o início. */
export function maskPixKey(key: string, type: 'cpf' | 'celular' | 'email' | 'aleatoria'): string {
  if (type === 'celular') return maskPhone(key);
  if (type === 'cpf') {
    const d = key.replace(/\D/g, '');
    return d.length === 11 ? `***.${d.slice(3, 6)}.***-${d.slice(-2)}` : '***.***.***-**';
  }
  if (type === 'email') {
    const [user, domain] = key.split('@');
    if (!domain) return '••••••';
    return `${(user ?? '').slice(0, 2)}•••@${domain}`;
  }
  return `${key.slice(0, 8)}…`;
}

/** Velo Coin (Velo 37): 1 Velo Coin = R$ 0,01. Os valores vêm em centavos. */
export function coinsLabel(cents: number): string {
  const n = Math.max(0, Math.round(cents));
  return `${n.toLocaleString('pt-BR')} Velo Coin${n === 1 ? '' : 's'}`;
}
