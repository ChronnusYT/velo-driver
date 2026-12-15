import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';

import { distanceText, stepIcon, stepText, type NavState } from '@/lib/route';

import { T, colors, fonts, radius } from './ui';

/** Semáforo desenhado (sem estado ao vivo: só a posição vem do mapa). */
export function TrafficLightIcon({ size = 1 }: { size?: number }) {
  return (
    <View style={[styles.light, { transform: [{ scale: size }] }]} accessibilityLabel="Semáforo">
      <View style={[styles.lamp, { backgroundColor: colors.dangerBright }]} />
      <View style={[styles.lamp, { backgroundColor: colors.amber }]} />
      <View style={[styles.lamp, { backgroundColor: colors.brandBright }]} />
    </View>
  );
}

/** Faixa verde no topo com a próxima manobra, como nos apps de navegação. */
export function NavBanner({
  nav,
  loading,
  voice,
  onToggleVoice,
}: {
  nav: NavState | null;
  loading: boolean;
  voice: boolean;
  onToggleVoice: () => void;
}) {
  const next = nav?.next;
  const label = next ? `${distanceText(nav.toNext)}. ${stepText(next)}` : 'Calculando a rota';
  return (
    <View style={styles.wrap} accessibilityRole="header" accessibilityLabel={label} accessibilityLiveRegion="polite">
      <View style={styles.row}>
        <View style={styles.iconBox}>
          {next ? (
            <Ionicons name={stepIcon(next)} size={34} color="#fff" />
          ) : (
            <Ionicons name={loading ? 'navigate' : 'navigate-outline'} size={30} color="#fff" />
          )}
        </View>
        <View style={{ flex: 1 }}>
          {next ? (
            <>
              <T style={styles.dist}>{next.type === 'arrive' && nav.toNext < 40 ? 'Chegou' : distanceText(nav.toNext)}</T>
              <T style={styles.instr} numberOfLines={2}>
                {stepText(next)}
              </T>
            </>
          ) : (
            <T style={styles.instr}>{loading ? 'Calculando a rota…' : 'Rota indisponível. Use o botão Waze.'}</T>
          )}
        </View>
        <Pressable
          onPress={onToggleVoice}
          hitSlop={8}
          accessibilityRole="switch"
          accessibilityState={{ checked: voice }}
          accessibilityLabel="Voz da navegação"
          style={styles.voice}>
          <Ionicons name={voice ? 'volume-high' : 'volume-mute'} size={22} color="#fff" />
        </Pressable>
      </View>
      {nav && (nav.then || nav.signalsBeforeNext > 0) && (
        <View style={styles.foot}>
          <T style={styles.footText} numberOfLines={1}>
            {nav.then ? `Depois: ${stepText(nav.then).toLowerCase()}` : ''}
          </T>
          {nav.signalsBeforeNext > 0 && (
            <View style={styles.signalPill}>
              <TrafficLightIcon size={0.55} />
              <T style={styles.footStrong}>
                {nav.signalsBeforeNext} {nav.signalsBeforeNext === 1 ? 'semáforo' : 'semáforos'}
                {nav.nextSignal != null ? ` · ${distanceText(nav.nextSignal)}` : ''}
              </T>
            </View>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    backgroundColor: colors.ink,
    borderRadius: radius.lg,
    paddingHorizontal: 14,
    paddingVertical: 12,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 4 },
    elevation: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  iconBox: { width: 44, alignItems: 'center' },
  dist: { color: '#fff', fontFamily: fonts.display, fontSize: 26, lineHeight: 30 },
  instr: { color: '#fff', fontFamily: fonts.semibold, fontSize: 15, lineHeight: 20 },
  voice: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: 'rgba(255,255,255,0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  foot: {
    marginTop: 10,
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.25)',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  footText: { color: '#fff', fontSize: 13, flex: 1 },
  footStrong: { color: '#fff', fontSize: 13, fontFamily: fonts.semibold },
  signalPill: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  light: {
    width: 16,
    height: 36,
    borderRadius: 6,
    backgroundColor: colors.ink,
    borderWidth: 1.5,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'space-evenly',
    paddingVertical: 2,
  },
  lamp: { width: 8, height: 8, borderRadius: 4 },
});
