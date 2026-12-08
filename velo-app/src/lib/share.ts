import { Share } from 'react-native';

import { supabase } from './supabase';

/** Página pública onde a família acompanha a corrida (publicada no Vercel). */
export const SHARE_BASE = 'https://velo-admin-omega.vercel.app/acompanhar.html?t=';

/** Gera o link da corrida e abre o compartilhar do celular (WhatsApp etc.). */
export async function shareRide(rideId: string, driverName?: string | null): Promise<string | null> {
  const { data, error } = await supabase.rpc('create_share_link', { p_ride_id: rideId });
  if (error || !data) return error?.message ?? 'Não foi possível gerar o link';
  const url = SHARE_BASE + data;
  await Share.share({
    message: `Estou numa corrida VELO${driverName ? ` com ${driverName.split(' ')[0]}` : ''}. Acompanhe em tempo real: ${url}`,
  });
  return null;
}
