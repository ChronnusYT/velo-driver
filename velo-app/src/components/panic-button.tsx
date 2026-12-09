import * as Location from 'expo-location';
import { useState } from 'react';
import { ActivityIndicator, Alert, Linking, Modal, Pressable, Share, StyleSheet, View } from 'react-native';

import { Button, Icon, T, colors, fonts, radius } from '@/components/ui';
import { supabase } from '@/lib/supabase';

/** Posição rápida: última conhecida (instantânea) ou a atual com precisão média. */
async function quickPosition(): Promise<{ lat: number; lng: number } | null> {
  try {
    const last = await Location.getLastKnownPositionAsync({ maxAge: 60000 });
    if (last) return { lat: last.coords.latitude, lng: last.coords.longitude };
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return { lat: pos.coords.latitude, lng: pos.coords.longitude };
  } catch {
    return null;
  }
}

/**
 * Botão de emergência. Avisa a central VELO com a posição, e oferece
 * ligar para o 190 e compartilhar a localização com alguém de confiança.
 */
export function PanicButton({ rideId, plate }: { rideId?: string | null; plate?: string | null }) {
  const [open, setOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<boolean | null>(null);
  const [pos, setPos] = useState<{ lat: number; lng: number } | null>(null);

  function confirm() {
    Alert.alert('Acionar emergência?', 'A central VELO recebe sua localização agora.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Acionar', style: 'destructive', onPress: fire },
    ]);
  }

  async function fire() {
    setOpen(true);
    setSending(true);
    setSent(null);
    const p = await quickPosition();
    setPos(p);
    const { error } = await supabase.rpc('trigger_panic', {
      p_ride_id: rideId ?? null,
      p_lat: p?.lat ?? null,
      p_lng: p?.lng ?? null,
    });
    setSent(!error);
    setSending(false);
  }

  function shareLocation() {
    const link = pos ? `https://maps.google.com/?q=${pos.lat},${pos.lng}` : '(localização indisponível)';
    const car = plate ? ` Carro placa ${plate}.` : '';
    Share.share({ message: `EMERGÊNCIA: estou em uma corrida VELO e preciso de ajuda.${car} Minha localização: ${link}` });
  }

  return (
    <>
      <Pressable
        onPress={confirm}
        accessibilityRole="button"
        accessibilityLabel="Emergência"
        accessibilityHint="Avisa a central VELO e oferece ligar para o 190"
        style={({ pressed }) => [styles.fab, pressed && { opacity: 0.85 }]}>
        <Icon name="shield-half" size={18} color="#fff" />
        <T style={styles.fabText}>SOS</T>
      </Pressable>

      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <View style={styles.backdrop}>
          <View style={styles.box}>
            <View style={styles.badge}>
              <Icon name="shield-half" size={32} color={colors.danger} />
            </View>
            <T v="title" style={{ textAlign: 'center' }}>
              Emergência
            </T>
            {sending ? (
              <View style={{ flexDirection: 'row', gap: 10, alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator color={colors.danger} />
                <T v="caption">Avisando a central VELO…</T>
              </View>
            ) : (
              <T v="caption" style={{ textAlign: 'center' }}>
                {sent
                  ? 'A central VELO foi avisada com sua localização. Se estiver em perigo, ligue para o 190.'
                  : 'Não conseguimos avisar a central agora. Ligue para o 190.'}
              </T>
            )}
            <Button title="Ligar 190 (Polícia)" icon="call" variant="danger" onPress={() => Linking.openURL('tel:190')} />
            <Button title="Compartilhar localização" icon="share-social-outline" variant="secondary" onPress={shareLocation} />
            <Button title="Ligar 192 (SAMU)" icon="medkit-outline" variant="ghost" size="md" onPress={() => Linking.openURL('tel:192')} />
            <Button title="Fechar" variant="ghost" size="md" onPress={() => setOpen(false)} />
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  fab: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    height: 46,
    paddingHorizontal: 14,
    borderRadius: 23,
    backgroundColor: colors.danger,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  fabText: { color: '#fff', fontFamily: fonts.bold, fontSize: 14, letterSpacing: 0.5 },
  backdrop: { flex: 1, backgroundColor: 'rgba(17,20,24,0.78)', justifyContent: 'center', padding: 24 },
  box: {
    backgroundColor: colors.bg,
    borderRadius: radius.xl,
    borderWidth: 1,
    borderColor: colors.danger,
    padding: 22,
    gap: 12,
  },
  badge: {
    alignSelf: 'center',
    width: 64,
    height: 64,
    borderRadius: 32,
    backgroundColor: 'rgba(198,47,47,0.15)',
    alignItems: 'center',
    justifyContent: 'center',
  },
});
