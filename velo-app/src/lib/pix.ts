/**
 * Código "Pix copia e cola" (BR Code estático do Banco Central), gerado no próprio app.
 * Sem empresa de pagamento e sem custo: o passageiro cola no app do banco e paga
 * direto na chave do motorista, com o valor da corrida já preenchido.
 * Formato EMV-MPM: campos ID + tamanho (2 dígitos) + valor, e CRC16 no final.
 */

export type PixKeyType = 'cpf' | 'celular' | 'email' | 'aleatoria';

export interface PixKey {
  type: PixKeyType;
  key: string;
  name: string | null;
}

const field = (id: string, value: string) => id + String(value.length).padStart(2, '0') + value;

/** Remove acentos e símbolos (o padrão aceita só ASCII simples). */
function clean(text: string, max: number) {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9 ]/g, '')
    .trim()
    .toUpperCase()
    .slice(0, max);
}

/** CRC16-CCITT (polinômio 0x1021, início 0xFFFF), exigido pelo Banco Central. */
export function crc16(payload: string) {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let b = 0; b < 8; b++) {
      crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

export function pixCopiaECola({
  key,
  name,
  city = 'NATAL',
  amountCents,
  txid = '***',
}: {
  key: string;
  name: string;
  city?: string;
  amountCents?: number;
  txid?: string;
}) {
  const account = field('00', 'br.gov.bcb.pix') + field('01', key);
  const payload =
    field('00', '01') +
    field('26', account) +
    field('52', '0000') +
    field('53', '986') +
    (amountCents && amountCents > 0 ? field('54', (amountCents / 100).toFixed(2)) : '') +
    field('58', 'BR') +
    field('59', clean(name, 25) || 'MOTORISTA VELO') +
    field('60', clean(city, 15) || 'NATAL') +
    field('62', field('05', clean(txid, 25) || '***')) +
    '6304';
  return payload + crc16(payload);
}

export const pixTypeLabel: Record<PixKeyType, string> = {
  cpf: 'CPF',
  celular: 'Celular',
  email: 'E-mail',
  aleatoria: 'Chave aleatória',
};
