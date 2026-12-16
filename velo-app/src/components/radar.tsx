import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { Icon, T, colors, fonts } from './ui';

/**
 * Radar de "procurando corridas" (Pacote 48).
 * Tela de radar de verdade: anéis finos, feixe verde girando que some aos
 * poucos, pontinhos piscando (um por pedido aberto na região, até 4) e uma
 * onda que pulsa para fora. Com pedidos na região, mostra o número num selo.
 * Tudo com o driver nativo (useNativeDriver) para não pesar no celular.
 */
const BLIPS = [
  { x: 0.7, y: 0.28, delay: 0 },
  { x: 0.26, y: 0.66, delay: 700 },
  { x: 0.74, y: 0.72, delay: 1300 },
  { x: 0.3, y: 0.3, delay: 1900 },
];

export function RadarIcon({ size = 56, count = 0 }: { size?: number; count?: number }) {
  const [spin] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));
  const [blink] = useState(() => BLIPS.map(() => new Animated.Value(0)));

  useEffect(() => {
    const anims = [
      Animated.loop(Animated.timing(spin, { toValue: 1, duration: 2400, easing: Easing.linear, useNativeDriver: true })),
      Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1800, easing: Easing.out(Easing.quad), useNativeDriver: true })),
      ...blink.map((v, i) =>
        Animated.loop(
          Animated.sequence([
            Animated.delay(BLIPS[i].delay),
            Animated.timing(v, { toValue: 1, duration: 260, useNativeDriver: true }),
            Animated.timing(v, { toValue: 0, duration: 1400, easing: Easing.in(Easing.quad), useNativeDriver: true }),
            Animated.delay(Math.max(0, 2400 - BLIPS[i].delay - 1660)),
          ]),
        ),
      ),
    ];
    anims.forEach((a) => a.start());
    return () => anims.forEach((a) => a.stop());
  }, [spin, pulse, blink]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.8, 1.45] });
  const waveOpacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] });
  const r = size / 2;
  const blips = Math.min(count, BLIPS.length);

  return (
    <View
      style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}
      accessibilityLabel={count ? `Radar ativo, ${count} pedidos na região` : 'Radar ativo, procurando corridas'}>
      {/* onda que pulsa para fora */}
      <Animated.View style={[styles.wave, { width: size, height: size, borderRadius: r, opacity: waveOpacity, transform: [{ scale }] }]} />
      <View style={[styles.base, { width: size, height: size, borderRadius: r }]}>
        {/* anéis */}
        <View style={[styles.ring, { width: size * 0.66, height: size * 0.66, borderRadius: size }]} />
        <View style={[styles.ring, { width: size * 0.33, height: size * 0.33, borderRadius: size }]} />
        <View style={[styles.cross, { width: 1, height: size }]} />
        <View style={[styles.cross, { width: size, height: 1 }]} />
        {/* feixe: quadrante com degradê que some no sentido contrário ao giro */}
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: r,
              height: r,
              borderTopLeftRadius: r,
              backgroundImage: 'linear-gradient(225deg, rgba(23,211,134,0.65) 0%, rgba(23,211,134,0.15) 55%, rgba(23,211,134,0) 100%)',
            }}
          />
          <View style={{ position: 'absolute', left: r - 0.75, top: 0, width: 1.5, height: r, backgroundColor: 'rgba(23,211,134,0.95)' }} />
        </Animated.View>
        {/* pedidos na região */}
        {BLIPS.slice(0, blips).map((b, i) => (
          <Animated.View
            key={i}
            style={[styles.blip, { left: b.x * size - 3, top: b.y * size - 3, opacity: blink[i], transform: [{ scale: blink[i].interpolate({ inputRange: [0, 1], outputRange: [0.4, 1] }) }] }]}
          />
        ))}
        <View style={styles.center}>
          <Icon name="car-sport" size={size * 0.3} color="#FFFFFF" />
        </View>
      </View>
      {count > 0 && (
        <View style={styles.badge}>
          <T style={styles.badgeTxt}>{count > 9 ? '9+' : count}</T>
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wave: { position: 'absolute', backgroundColor: colors.brandBright },
  base: { backgroundColor: '#061636', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', borderWidth: 1, borderColor: 'rgba(23,211,134,0.45)' },
  ring: { position: 'absolute', borderWidth: 1, borderColor: 'rgba(255,255,255,0.18)' },
  cross: { position: 'absolute', backgroundColor: 'rgba(255,255,255,0.08)' },
  blip: { position: 'absolute', width: 6, height: 6, borderRadius: 3, backgroundColor: '#7CFFC9', boxShadow: '0 0 6px rgba(124,255,201,0.9)' },
  center: { width: 24, height: 24, borderRadius: 12, backgroundColor: 'rgba(10,31,68,0.85)', alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', right: -4, top: -4, minWidth: 20, height: 20, borderRadius: 10, paddingHorizontal: 5, backgroundColor: colors.brandBright, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#0A1F44' },
  badgeTxt: { fontFamily: fonts.bold, fontSize: 11, color: '#04103A' },
});
