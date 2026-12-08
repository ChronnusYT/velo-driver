import { useEffect, useState } from 'react';
import { Animated, Easing, StyleSheet, View } from 'react-native';

import { Icon, colors } from './ui';

/** Ícone de radar girando: mostra que o app está procurando corridas. */
export function RadarIcon({ size = 46 }: { size?: number }) {
  const [spin] = useState(() => new Animated.Value(0));
  const [pulse] = useState(() => new Animated.Value(0));

  useEffect(() => {
    const a = Animated.loop(Animated.timing(spin, { toValue: 1, duration: 2200, easing: Easing.linear, useNativeDriver: true }));
    const b = Animated.loop(Animated.timing(pulse, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }));
    a.start();
    b.start();
    return () => {
      a.stop();
      b.stop();
    };
  }, [spin, pulse]);

  const rotate = spin.interpolate({ inputRange: [0, 1], outputRange: ['0deg', '360deg'] });
  const scale = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.25] });
  const opacity = pulse.interpolate({ inputRange: [0, 1], outputRange: [0.5, 0] });
  const r = size / 2;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }} accessibilityLabel="Radar de chamadas ativo">
      <Animated.View style={[styles.ring, { width: size, height: size, borderRadius: r, opacity, transform: [{ scale }] }]} />
      <View style={[styles.base, { width: size, height: size, borderRadius: r }]}>
        <Animated.View style={[StyleSheet.absoluteFill, { transform: [{ rotate }] }]}>
          <View style={[styles.sweep, { width: r, height: r, borderTopLeftRadius: r }]} />
        </Animated.View>
        <Icon name="car-sport" size={size * 0.38} color="#FFFFFF" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  ring: { position: 'absolute', backgroundColor: colors.brandBright },
  base: { backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  sweep: { position: 'absolute', top: 0, left: 0, backgroundColor: 'rgba(0,205,149,0.45)' },
});
