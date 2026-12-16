/**
 * Cartão cadastrado no app (crédito/débito) — ESTRUTURA PRONTA, SEM
 * FUNCIONALIDADE (decisão do Riccardo, Pacote 51).
 *
 * Hoje NÃO cobra nada e NÃO guarda número de cartão em lugar nenhum.
 * Quando a VELO tiver CNPJ (ME) e conta no provedor (Mercado Pago/Efí),
 * ligar aqui:
 *  1. `CARD_APP_ENABLED = true` (e o método 'card_app' no servidor/SQL);
 *  2. `tokenizeCard` chama o componente/SDK do provedor no aparelho —
 *     o número nunca passa pela VELO; guardamos só token, bandeira e
 *     os 4 últimos dígitos (`SavedCardSummary`);
 *  3. `chargeRide` chama a Edge Function de cobrança (chave secreta só
 *     no servidor) com split/repasse ao motorista e webhook de
 *     aprovação/recusa (recusa vira pendência, como o calote atual).
 */

export const CARD_APP_ENABLED = false;

export const CARD_APP_NOTICE =
  'Cartão no app está em construção. Ele ativa quando a VELO tiver CNPJ e conta no provedor de pagamento. Por enquanto, pague com Pix, dinheiro ou cartão na maquininha do motorista.';

/** O que a VELO poderá guardar depois da tokenização — nunca o número. */
export interface SavedCardSummary {
  providerToken: string;
  brand: string;
  last4: string;
  kind: 'credito' | 'debito';
}

export interface CardPaymentProvider {
  tokenizeCard(): Promise<SavedCardSummary>;
  chargeRide(input: { rideId: string; amountCents: number; card: SavedCardSummary }): Promise<{ approved: boolean }>;
}

/** Provedor ainda não ligado: qualquer chamada falha de forma explícita. */
export const cardPaymentProvider: CardPaymentProvider = {
  async tokenizeCard() {
    throw new Error(CARD_APP_NOTICE);
  },
  async chargeRide() {
    throw new Error(CARD_APP_NOTICE);
  },
};
