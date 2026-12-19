import { useEffect, useState } from 'react';
import { Animated, Pressable, StyleSheet, View } from 'react-native';

import { Button, Icon, Row, T, colors, fonts, motion, radius } from './ui';
import { money, paymentLabel, areaOf, shortAddress } from '@/lib/format';
import type { OpenRide } from '@/lib/types';

/**
 * Radar de chamadas: corridas que o motorista deixou passar e que continuam sem
 * motorista. Ele pode abrir a lista a qualquer momento e aceitar uma delas.
 */
export function CallRadar({ rides, busyId, onAccept }: { rides: OpenRide[]; busyId: string | null; onAccept: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const [fade] = useState(() => new Animated.Value(0));
  // DS VELO: lista entra com fade de 200ms ao abrir, em vez de aparecer seca.
  useEffect(() => {
    if (open) {
      fade.setValue(0);
      Animated.timing(fade, { toValue: 1, duration: motion.fade, useNativeDriver: true }).start();
    }
  }, [open, fade]);
  if (!rides.length) return null;
  const net = (r: OpenRide) => (r.commission_cents != null ? r.fare_cents - r.commission_cents : r.fare_cents);

  return (
    <View style={styles.box}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={`Radar de chamadas, ${rides.length} em aberto`}
        style={styles.head}>
        <Icon name="radio-outline" size={20} color={colors.brand} />
        <T v="strong" style={{ flex: 1 }}>
          Radar · {rides.length} chamada{rides.length > 1 ? 's' : ''} em aberto
        </T>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open &&
        <Animated.View style={{ opacity: fade }}>
        {rides.map((r) => (
          <View key={r.id} style={styles.item}>
            <Row style={{ justifyContent: 'space-between' }}>
              <T style={styles.price}>{money(net(r))}</T>
              <T v="caption">
                {Number(r.pickup_km).toFixed(1).replace('.', ',')} km até o passageiro · {paymentLabel[r.payment_method]}
              </T>
            </Row>
            <T v="caption" numberOfLines={1}>
              {r.category_name ? `${r.category_name} · ` : ''}
              {Number(r.distance_km).toFixed(1).replace('.', ',')} km · para {areaOf(r.dest_address) ?? shortAddress(r.dest_address)}
            </T>
            <Button title="Aceitar" icon="checkmark" size="md" loading={busyId === r.id} onPress={() => onAccept(r.id)} />
          </View>
        ))}
        </Animated.View>}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.bg, overflow: 'hidden' },
  head: { flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 },
  item: { gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: colors.border },
  price: { fontFamily: fonts.display, fontSize: 20, color: colors.text },
});
