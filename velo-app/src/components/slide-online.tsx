import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, PanResponder, StyleSheet, View } from 'react-native';

import { Icon, T, colors, fonts } from './ui';

const THUMB = 56;
const TRACK_H = 68;

/**
 * Controle deslizante "Deslize para ficar online" (design premium).
 * O motorista arrasta o botão coral até o fim da trilha para ficar online.
 * Sem gesto de arrastar não liga — evita ficar online por toque acidental.
 * - Arraste até ~70% da trilha e solte: dispara onGoOnline.
 * - Soltou antes: o botão volta sozinho para o começo.
 * - Toque (leitor de tela): a ação de acessibilidade "ativar" também liga.
 * - Enquanto busy, o botão mostra carregando e não aceita gesto.
 * O gesto é horizontal, então não briga com o painel inferior, que só
 * captura arrastes predominantemente verticais.
 *
 * O PanResponder é criado uma só vez; os handlers leem os valores atuais
 * através de `latest` — sem isto, o gesto capturaria maxDx = 0 do primeiro
 * render (a trilha ainda não foi medida) e qualquer toque dispararia
 * onGoOnline, sem precisar arrastar.
 */
export function SlideToOnline({
  onGoOnline,
  busy,
  busyLabel,
  disabled,
}: {
  onGoOnline: () => void;
  busy?: boolean;
  /** etapa atual (Pacote 43): "Localizando…", "Conectando…" */
  busyLabel?: string;
  disabled?: boolean;
}) {
  const [trackW, setTrackW] = useState(0);
  const [x] = useState(() => new Animated.Value(0));
  const pos = useRef(0);
  const maxDx = Math.max(0, trackW - THUMB - 12);

  // Valores atuais para os handlers do PanResponder (criado uma só vez).
  const latest = useRef({ busy, disabled, maxDx, onGoOnline });
  useEffect(() => {
    latest.current = { busy, disabled, maxDx, onGoOnline };
  });

  // se a tentativa de ficar online falhar, o botão volta para o começo
  useEffect(() => {
    if (!busy) {
      pos.current = 0;
      x.setValue(0);
    }
  }, [busy, x]);

  // eslint-disable-next-line react-hooks/refs -- os handlers do PanResponder só rodam no gesto (nunca no render); latest.current mantém os valores atuais
  const [pan] = useState(() =>
    PanResponder.create({
      onStartShouldSetPanResponder: () => !latest.current.busy && !latest.current.disabled,
      onMoveShouldSetPanResponder: (_, g) => !latest.current.busy && !latest.current.disabled && Math.abs(g.dx) > 6,
      onPanResponderMove: (_, g) => {
        const next = Math.max(0, Math.min(pos.current + g.dx, latest.current.maxDx));
        x.setValue(next);
      },
      onPanResponderRelease: (_, g) => {
        const end = Math.max(0, Math.min(pos.current + g.dx, latest.current.maxDx));
        if (end >= latest.current.maxDx * 0.7) {
          pos.current = latest.current.maxDx;
          Animated.timing(x, { toValue: latest.current.maxDx, duration: 120, useNativeDriver: false }).start(() => latest.current.onGoOnline());
        } else {
          pos.current = 0;
          Animated.spring(x, { toValue: 0, useNativeDriver: false }).start();
        }
      },
    }),
  );

  const fillW =
    maxDx > 0
      ? x.interpolate({ inputRange: [0, maxDx], outputRange: [THUMB, Math.max(THUMB, trackW)] })
      : THUMB;

  return (
    <View
      onLayout={(e) => setTrackW(Math.round(e.nativeEvent.layout.width))}
      style={[styles.track, (busy || disabled) && { opacity: 0.6 }]}
      accessibilityRole="button"
      accessibilityLabel="Deslize para ficar online"
      accessibilityHint="Deslize o botão para a direita para começar a receber corridas"
      accessibilityActions={[{ name: 'activate', label: 'Ficar online' }]}
      onAccessibilityAction={() => {
        if (!busy && !disabled) onGoOnline();
      }}>
      <Animated.View style={[styles.fill, { width: fillW }]} />
      <T style={styles.label}>{busy ? (busyLabel ?? 'Ficando online…') : 'Deslize para ficar online'}</T>
      <Animated.View
        {...pan.panHandlers}
        style={[styles.thumb, { transform: [{ translateX: x }] }]}>
        {busy ? (
          <ActivityIndicator color="#FFFFFF" />
        ) : (
          <Icon name="power" size={26} color="#FFFFFF" />
        )}
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  track: {
    height: TRACK_H,
    borderRadius: TRACK_H / 2,
    backgroundColor: colors.surface2,
    borderWidth: 1,
    borderColor: colors.border,
    justifyContent: 'center',
    overflow: 'hidden',
  },
  fill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: colors.coral,
    opacity: 0.18,
    borderRadius: TRACK_H / 2,
  },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 15,
    color: colors.muted,
    textAlign: 'center',
    paddingHorizontal: THUMB + 16,
  },
  thumb: {
    position: 'absolute',
    left: 6,
    width: THUMB,
    height: THUMB,
    borderRadius: THUMB / 2,
    backgroundColor: colors.coral,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
});
