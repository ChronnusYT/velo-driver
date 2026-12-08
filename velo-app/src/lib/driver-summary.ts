import type { DriverLevel } from './types';

export type DocType = 'cnh' | 'crlv' | 'antecedentes' | 'selfie' | 'residencia';
export type DocStatus = 'pending' | 'approved' | 'rejected' | 'expired';

export interface DriverDoc {
  status: DocStatus;
  note: string | null;
  expires_at: string | null;
  submitted_at: string;
}

/** Retorno de my_driver_summary() (Velo 12) */
export interface DriverSummary {
  name: string;
  phone: string | null;
  status: 'pending' | 'approved' | 'blocked';
  rating: number;
  rating_count: number;
  member_since: string;
  cnh_last4: string;
  cnh_has_ear: boolean;
  categories: string[] | null;
  rides_total: number;
  completion_30d: number | null;
  level: DriverLevel | null;
  vehicle: { plate: string; model: string; color: string; year: number | null } | null;
  documents: Partial<Record<DocType, DriverDoc>>;
  vehicle_request: {
    status: 'pending' | 'approved' | 'rejected' | 'cancelled';
    plate: string;
    model: string;
    color: string;
    year: number;
    note: string | null;
    created_at: string;
  } | null;
}

/** Documentos que a VELO pede, na ordem em que aparecem. */
export const DOCS: { type: DocType; title: string; hint: string; expires: boolean; icon: 'card-outline' | 'document-text-outline' | 'shield-checkmark-outline' | 'person-circle-outline' | 'home-outline' }[] = [
  { type: 'cnh', title: 'CNH com EAR', hint: 'Foto da CNH aberta, frente e verso legíveis, com a observação EAR', expires: true, icon: 'card-outline' },
  { type: 'crlv', title: 'Documento do veículo (CRLV)', hint: 'CRLV-e do ano atual, no seu nome ou com autorização do dono', expires: true, icon: 'document-text-outline' },
  { type: 'antecedentes', title: 'Antecedentes criminais', hint: 'Certidão emitida nos últimos 90 dias (Polícia Federal ou SSP-RN)', expires: false, icon: 'shield-checkmark-outline' },
  { type: 'selfie', title: 'Foto de perfil', hint: 'Selfie de frente, sem óculos escuros e sem boné. É a foto que o passageiro vê', expires: false, icon: 'person-circle-outline' },
  { type: 'residencia', title: 'Comprovante de residência', hint: 'Conta de água, luz ou internet dos últimos 3 meses', expires: false, icon: 'home-outline' },
];

export const docStatusInfo: Record<DocStatus | 'missing', { label: string; tone: 'brand' | 'warning' | 'danger' | 'neutral' | 'info' }> = {
  missing: { label: 'Não enviado', tone: 'neutral' },
  pending: { label: 'Em análise', tone: 'info' },
  approved: { label: 'Aprovado', tone: 'brand' },
  rejected: { label: 'Recusado', tone: 'danger' },
  expired: { label: 'Vencido', tone: 'danger' },
};

/** Quantos documentos ainda pedem ação do motorista. */
export function docsNeedingAction(s: DriverSummary | null): number {
  if (!s) return 0;
  return DOCS.filter((d) => {
    const st = s.documents?.[d.type]?.status;
    return !st || st === 'rejected' || st === 'expired';
  }).length;
}
