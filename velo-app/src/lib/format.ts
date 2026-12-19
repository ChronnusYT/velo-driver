import type { PaymentMethod, RideStatus } from './types';

/** Valor escondido (botão de olho, Pacote 40). */
export const HIDDEN_MONEY = 'R$ ••••';

export function money(cents: number): string {
  return (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
}

/** Valor falado por extenso simples: 2166 -> "21 reais e 66 centavos". */
export function spokenMoney(cents: number): string {
  const total = Math.max(0, Math.round(cents));
  const reais = Math.floor(total / 100);
  const cent = total % 100;
  const r = `${reais} ${reais === 1 ? 'real' : 'reais'}`;
  return cent ? `${r} e ${cent} ${cent === 1 ? 'centavo' : 'centavos'}` : r;
}

/** Pacote 40: o motorista vê o status do ponto de vista dele. */
export const driverStatusLabel: Record<RideStatus, string> = {
  requested: 'Nova corrida',
  accepted: 'Corrida aceita',
  arriving: 'Indo buscar o passageiro',
  in_progress: 'Levando ao destino',
  completed: 'Concluída',
  cancelled: 'Cancelada',
};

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
  card: 'Cartão',
};

/** "no Pix", "em dinheiro", "no cartão" — para frases como "Recebeu R$ 12 no cartão?" */
export const paymentIn: Record<PaymentMethod, string> = {
  cash: 'em dinheiro',
  pix: 'no Pix',
  card: 'no cartão',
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

const UF_NAMES = new Set([
  'acre', 'alagoas', 'amapá', 'amazonas', 'bahia', 'ceará', 'distrito federal', 'espírito santo', 'goiás',
  'maranhão', 'mato grosso', 'mato grosso do sul', 'minas gerais', 'pará', 'paraíba', 'paraná', 'pernambuco',
  'piauí', 'rio de janeiro', 'rio grande do norte', 'rio grande do sul', 'rondônia', 'roraima', 'santa catarina',
  'são paulo', 'sergipe', 'tocantins',
]);

/**
 * Bairro e cidade de um endereço do mapa (texto do LocationIQ/OSM, ex.:
 * "512, Avenida Rio Branco, Cidade Alta, Natal, Região Geográfica Imediata
 * de Natal, ..., Rio Grande do Norte, 59025-000, Brasil" → "Cidade Alta · Natal").
 * Tira país, CEP, estado e as regiões do IBGE; o penúltimo pedaço que sobra
 * é o bairro e o último é a cidade. Sem bairro reconhecível, devolve só a cidade.
 * Devolve null quando o texto não tem partes suficientes.
 */
export function areaOf(address: string | null | undefined): string | null {
  if (!address) return null;
  const parts = address
    .split(',')
    .map((p) => p.trim())
    .filter((p) => {
      const l = p.toLowerCase();
      if (!p || l === 'brasil' || l === 'brazil') return false;
      if (/^\d{5}-?\d{3}$/.test(p)) return false; // CEP
      if (UF_NAMES.has(l) || /^[A-Z]{2}$/.test(p)) return false; // estado
      if (/^(região|regiao|microrregião|mesorregião|região geográfica|região metropolitana)\b/i.test(p)) return false;
      return true;
    });
  if (parts.length < 3) return null; // só rua/número: não dá para saber o bairro
  const city = parts[parts.length - 1];
  const hood = parts[parts.length - 2];
  // o pedaço antes da cidade pode ser a própria rua (endereço sem bairro no OSM)
  const looksStreet = /^(rua|avenida|av\.?|travessa|alameda|rodovia|estrada|praça|largo|beco|br-|rn-)/i.test(hood) || /^\d+[a-z]?$/i.test(hood);
  return looksStreet || hood === shortAddress(address).split(',')[0] ? city : `${hood} · ${city}`;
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

/** Pacote 40: e-mail na tela sem expor o endereço inteiro: "al•••@gmail.com". */
export function maskEmail(email: string | null | undefined): string {
  if (!email) return '';
  const [user, domain] = email.split('@');
  if (!domain) return '••••••';
  return `${(user ?? '').slice(0, 2)}•••@${domain}`;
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

/** Nome de exibição da categoria pelo código (Velo 37). */
const CATEGORY_NAME: Record<string, string> = {
  carro: 'VELO Carro',
  premium: 'VELO Premium',
  moto: 'VELO Moto',
  conforto: 'VELO Conforto',
  xl: 'VELO XL',
  pet: 'VELO Pet',
  entrega_moto: 'VELO Entrega Moto',
  entrega_carro: 'VELO Entrega Carro',
};
export function categoryLabel(code: string | null | undefined): string {
  return CATEGORY_NAME[code ?? 'carro'] ?? 'VELO';
}

/**
 * Tempo de plataforma a partir da data de cadastro, atualizando sozinho
 * conforme o tempo passa (Pacote 56, pedido do dono): menos de 1 mês =
 * "Novo / na VELO"; meses completos = "X meses / de VELO"; 1 ano =
 * "1 ano / de VELO"; 2 anos ou mais = "+ X anos / de VELO".
 */
export function platformTime(dateStr: string | null | undefined): { value: string; label: string } {
  if (!dateStr) return { value: '—', label: 'de VELO' };
  const start = new Date(dateStr);
  if (Number.isNaN(start.getTime())) return { value: '—', label: 'de VELO' };
  const now = new Date();
  let months = (now.getFullYear() - start.getFullYear()) * 12 + (now.getMonth() - start.getMonth());
  if (now.getDate() < start.getDate()) months -= 1;
  if (months < 1) return { value: 'Novo', label: 'na VELO' };
  if (months < 12) return { value: months === 1 ? '1 mês' : `${months} meses`, label: 'de VELO' };
  const years = Math.floor(months / 12);
  return { value: years === 1 ? '1 ano' : `+ ${years} anos`, label: 'de VELO' };
}
