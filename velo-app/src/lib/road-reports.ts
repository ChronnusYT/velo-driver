import type MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import type { ComponentProps } from 'react';

export type ReportKind = 'transito' | 'policia' | 'acidente' | 'perigo' | 'fechamento' | 'faixa' | 'mapa' | 'tempo';
type McIcon = ComponentProps<typeof MaterialCommunityIcons>['name'];

const RED = '#E5394A';
const BLUE = '#3D5AFE';
const AMBER = '#FFA800';

/** Tipos de aviso, na ordem da tela (igual ao modelo enviado). */
export const REPORT_KINDS: { kind: ReportKind; label: string; color: string; icon: McIcon; dark?: boolean }[] = [
  { kind: 'transito', label: 'Trânsito', color: RED, icon: 'car-multiple' },
  { kind: 'policia', label: 'Polícia', color: BLUE, icon: 'police-badge' },
  { kind: 'acidente', label: 'Acidente', color: RED, icon: 'car-emergency' },
  { kind: 'perigo', label: 'Perigo', color: AMBER, icon: 'alert', dark: true },
  { kind: 'fechamento', label: 'Fechamento de rua', color: AMBER, icon: 'boom-gate', dark: true },
  { kind: 'faixa', label: 'Faixa fechada', color: AMBER, icon: 'traffic-cone', dark: true },
  { kind: 'mapa', label: 'Problema no mapa', color: RED, icon: 'map-marker-question' },
  { kind: 'tempo', label: 'Mau tempo', color: BLUE, icon: 'weather-lightning-rainy' },
];

export const reportMeta = (k: string) => REPORT_KINDS.find((x) => x.kind === k) ?? REPORT_KINDS[3];

export interface RoadReport {
  id: string;
  kind: ReportKind;
  lat: number;
  lng: number;
  confirms: number;
  created_at: string;
  mine?: boolean;
  active?: boolean;
}
