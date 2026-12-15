import * as ImagePicker from 'expo-image-picker';

import { supabase } from './supabase';

/**
 * Selfie do dia (Velo 20): câmera frontal, envia para a pasta privada do motorista
 * e registra no banco. Retorna o status de hoje ('pending' | 'approved') ou lança erro.
 */
export async function takeDailySelfie(uid: string): Promise<{ mode: string; status: string | null }> {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) throw new Error('Libere a câmera para tirar a selfie do dia.');
  const r = await ImagePicker.launchCameraAsync({
    mediaTypes: ['images'],
    quality: 0.6,
    allowsEditing: true,
    aspect: [1, 1],
    cameraType: ImagePicker.CameraType.front,
  });
  if (r.canceled || !r.assets?.[0]) throw new Error('CANCELADA');
  const asset = r.assets[0];
  const day = new Date().toISOString().slice(0, 10);
  const path = `${uid}/daily-${day}-${Date.now()}.jpg`;
  const body = await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from('driver-docs').upload(path, body, { contentType: asset.mimeType ?? 'image/jpeg', upsert: false });
  if (up.error) throw up.error;
  const { data, error } = await supabase.rpc('submit_daily_selfie', { p_file_path: path });
  if (error) throw error;
  return data as { mode: string; status: string | null };
}

/** Códigos que o banco devolve quando falta a selfie do dia. */
export function selfieCode(message: string): 'missing' | 'review' | 'rejected' | 'blocked' | null {
  if (message.includes('SELFIE_BLOQUEADA')) return 'blocked';
  if (message.includes('SELFIE_DO_DIA')) return 'missing';
  if (message.includes('SELFIE_EM_ANALISE')) return 'review';
  if (message.includes('SELFIE_RECUSADA')) return 'rejected';
  return null;
}
