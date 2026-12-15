import * as ImagePicker from 'expo-image-picker';
import { useCallback, useEffect, useState } from 'react';

import { supabase } from './supabase';

/**
 * Foto de perfil com aprovação da gestão (Velo 37).
 * A foto enviada fica "em análise" e só aparece no app depois que alguém
 * da equipe aprova no painel. Enquanto isso, continua a foto anterior
 * (ou as iniciais).
 */
export type PhotoStatus = 'none' | 'pending' | 'approved' | 'rejected';

export interface MyPhoto {
  status: PhotoStatus;
  url: string | null; // foto aprovada (link temporário)
  note: string | null; // motivo da recusa
}

const BUCKET = 'avatars';

async function signed(path: string | null | undefined) {
  if (!path) return null;
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 60 * 60);
  return data?.signedUrl ?? null;
}

/** Foto e situação do próprio usuário; recarrega com reload(). */
export function useMyPhoto(enabled = true) {
  const [photo, setPhoto] = useState<MyPhoto>({ status: 'none', url: null, note: null });

  const reload = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_profile_photo');
    if (error || !data) return; // servidor sem o Velo 37: fica nas iniciais
    const d = data as { status: PhotoStatus; approved_path: string | null; note: string | null };
    setPhoto({ status: d.status ?? 'none', url: await signed(d.approved_path), note: d.note ?? null });
  }, []);

  useEffect(() => {
    if (!enabled) return;
    const t = setTimeout(reload, 0);
    return () => clearTimeout(t);
  }, [enabled, reload]);

  return { photo, reload };
}

/**
 * Escolhe (câmera ou galeria), envia para a pasta privada do usuário e
 * manda para análise. Lança 'CANCELADA' se a pessoa desistir.
 */
export async function submitProfilePhoto(uid: string, from: 'camera' | 'library') {
  const perm =
    from === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error(from === 'camera' ? 'Libere a câmera para tirar a foto.' : 'Libere o acesso às fotos.');
  const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, allowsEditing: true, aspect: [1, 1] };
  const r =
    from === 'camera'
      ? await ImagePicker.launchCameraAsync({ ...opts, cameraType: ImagePicker.CameraType.front })
      : await ImagePicker.launchImageLibraryAsync(opts);
  if (r.canceled || !r.assets?.[0]) throw new Error('CANCELADA');
  const asset = r.assets[0];
  const path = `${uid}/foto-${Date.now()}.jpg`;
  const body = await (await fetch(asset.uri)).arrayBuffer();
  const up = await supabase.storage.from(BUCKET).upload(path, body, { contentType: asset.mimeType ?? 'image/jpeg', upsert: false });
  if (up.error) throw up.error;
  const { error } = await supabase.rpc('submit_profile_photo', { p_path: path });
  if (error) throw error;
}

export const photoStatusLabel: Record<PhotoStatus, string> = {
  none: 'Sem foto',
  pending: 'Foto em análise',
  approved: 'Foto aprovada',
  rejected: 'Foto recusada',
};
