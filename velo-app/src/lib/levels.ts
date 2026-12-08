import type { IconName } from '@/components/ui';

import type { DriverLevelName } from './types';

/** Nome, cor e ícone de cada nível do motorista. */
export const levelInfo: Record<DriverLevelName, { label: string; color: string; icon: IconName }> = {
  bronze: { label: 'Bronze', color: '#9A5521', icon: 'medal-outline' },
  prata: { label: 'Prata', color: '#5B6778', icon: 'medal' },
  ouro: { label: 'Ouro', color: '#946B00', icon: 'trophy' },
  diamante: { label: 'Diamante', color: '#0E7490', icon: 'diamond' },
};
