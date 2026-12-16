import { useEffect, useState, type ReactNode } from 'react';
import { Animated, PanResponder, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { GlassLayer } from './liquid-glass';
import { Icon, T, colors, motion, motionEasing, radius } from './ui';

// Pacote 47: área de toque da alça generosa (48) para recolher/expandir sem esforço.
const HANDLE = 48;

/**
 * Painel inferior que desliza POR CIMA do mapa (padrão dos apps de mobilidade): arrasta para cima
 * (mais informações) e para baixo (mais mapa). O movimento é animado pela placa de
 * vídeo (translateY), sem redimensionar o mapa a cada quadro — por isso fica leve.
 * - Arrasta pela alça, pelo topo ou pelo conteúdo (quando a lista está no começo).
 * - Toque na alça abre/fecha.
 * - `footer` fica sempre visível embaixo (botão principal: aceitar, embarcou...).
 * - `more` fica logo abaixo do conteúdo: aparece ao puxar o painel para cima.
 * - `expandWhen` muda → o painel abre sozinho (ex.: chegou uma oferta).
 * - `onVisibleHeight` informa a altura visível recolhida (para posicionar botões do mapa).
 */
export function DraggableSheet({
  children,
  footer,
  more,
  expandWhen,
  peek = 0.42,
  full = 0.86,
  onVisibleHeight,
  hint,
  variant = 'light',
}: {
  children: ReactNode;
  /** dica curta mostrada só com o painel fechado (ex.: "Puxe para cima para ficar offline") */
  hint?: string;
  footer?: ReactNode;
  /** conteúdo extra que aparece ao puxar o painel para cima */
  more?: ReactNode;
  expandWhen?: string | number | boolean | null;
  /** altura máxima recolhida (fração da tela) */
  peek?: number;
  /** altura aberta (fração da tela) */
  full?: number;
  /** 'blue' = vidro azul-marinho da logo (Pacote 47, escolha da categoria) */
  variant?: 'light' | 'blue';
  onVisibleHeight?: (h: number) => void;
}) {
  const { height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const [mainH, setMainH] = useState(0); // conteúdo principal (sem o "more")
  const [allH, setAllH] = useState(0); // conteúdo inteiro
  const [footerH, setFooterH] = useState(0);
  const [expanded, setExpanded] = useState(false);

  const bottomPad = insets.bottom + 12;
  const chrome = HANDLE + footerH + bottomPad;
  const sheetH = Math.min(Math.round(height * full), chrome + Math.max(allH, mainH));
  const collapsedH = Math.min(Math.round(height * peek), chrome + mainH, sheetH);
  const travel = Math.max(0, sheetH - collapsedH); // 0 = nada para abrir

  const [y] = useState(() => new Animated.Value(0)); // 0 = aberto; travel = recolhido
  const [g0] = useState(() => ({ start: 0, pos: 0, travel: 0, expanded: false, scrollY: 0, snap: (_o: boolean) => {} }));

  const snap = (open: boolean) => {
    const to = open ? 0 : travel;
    setExpanded(open && travel > 0);
    // eslint-disable-next-line react-hooks/immutability
    g0.pos = to;
    // DS VELO: slide 300ms com easing cubic-bezier(.16,1,.3,1) — sem spring solto.
    Animated.timing(y, { toValue: to, duration: motion.slide, easing: motionEasing, useNativeDriver: true }).start();
  };

  // mantém o painel no lugar certo quando o conteúdo muda de tamanho
  useEffect(() => {
    /* eslint-disable react-hooks/immutability */
    g0.travel = travel;
    g0.expanded = expanded;
    g0.snap = snap;
    /* eslint-enable react-hooks/immutability */
    const to = expanded ? 0 : travel;
    if (Math.abs(g0.pos - to) > 1) {
      g0.pos = to;
      Animated.timing(y, { toValue: to, duration: motion.fade, easing: motionEasing, useNativeDriver: true }).start();
    }
  });

  useEffect(() => {
    onVisibleHeight?.(collapsedH);
  }, [collapsedH, onVisibleHeight]);

  // abre sozinho quando chega algo importante
  useEffect(() => {
    if (expandWhen) {
      const t = setTimeout(() => g0.snap(true), 0);
      return () => clearTimeout(t);
    }
  }, [expandWhen, g0]);

  const [{ handlePan, contentPan }] = useState(() => {
    const handlers = {
      onPanResponderGrant: () => {
        g0.start = g0.pos;
      },
      onPanResponderMove: (_: unknown, g: { dy: number }) => {
        const v = Math.max(-20, Math.min(g0.travel + 20, g0.start + g.dy));
        g0.pos = v;
        y.setValue(v);
      },
      onPanResponderRelease: (_: unknown, g: { dy: number; dx: number; vy: number }) => {
        // toque na alça alterna recolher/expandir (não depende só de arrasto)
        if (Math.abs(g.dy) < 6 && Math.abs(g.dx) < 6) return g0.snap(!g0.expanded);
        // arrasto decidido (>56px) ou rápido manda na direção; senão, para no ponto mais perto
        const open =
          g.dy < -56 || g.vy < -0.25 ? true : g.dy > 56 || g.vy > 0.25 ? false : g0.start + g.dy < g0.travel / 2;
        g0.snap(open);
      },
      onPanResponderTerminate: () => g0.snap(g0.expanded),
      onPanResponderTerminationRequest: () => false,
    };
    return {
      handlePan: PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        ...handlers,
      }),
      contentPan: PanResponder.create({
        onMoveShouldSetPanResponderCapture: (_, g) => {
          if (g0.travel <= 0) return false;
          if (Math.abs(g.dy) < 8 || Math.abs(g.dy) < Math.abs(g.dx) * 1.5) return false;
          if (!g0.expanded) return g.dy < 0;
          return g.dy > 0 && g0.scrollY <= 0;
        },
        ...handlers,
      }),
    };
  });

  return (
    <View style={[styles.wrap, { height: sheetH + 40 }]} pointerEvents="box-none">
      <Animated.View style={[styles.sheet, { height: sheetH, transform: [{ translateY: y }] }]}>
        {/* Pacote 39: painel com aparência Liquid Glass */}
        <GlassLayer style={styles.glassTop} variant={variant} opacity={variant === 'blue' ? 0.92 : 0.86} />
        <View
          {...handlePan.panHandlers}
          style={styles.handleArea}
          accessibilityRole="adjustable"
          accessibilityLabel={expanded ? 'Recolher painel' : 'Abrir painel com mais opções'}
          accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }, { name: 'activate' }]}
          onAccessibilityAction={(e) =>
            snap(e.nativeEvent.actionName === 'decrement' ? false : e.nativeEvent.actionName === 'increment' ? true : !expanded)
          }>
          <View style={[styles.handle, variant === 'blue' && { backgroundColor: 'rgba(255,255,255,0.8)' }]} />
          {travel > 0 && (
            <Icon
              name={expanded ? 'chevron-down' : 'chevron-up'}
              size={16}
              color={variant === 'blue' ? 'rgba(255,255,255,0.85)' : colors.muted}
            />
          )}
        </View>
        <View style={{ flex: 1 }} {...contentPan.panHandlers}>
          <ScrollView
            bounces={false}
            keyboardShouldPersistTaps="handled"
            scrollEnabled={expanded}
            scrollEventThrottle={32}
            onScroll={(e) => {
              /* eslint-disable-next-line react-hooks/immutability */
              g0.scrollY = e.nativeEvent.contentOffset.y;
            }}
            onContentSizeChange={(_, h) => setAllH(Math.round(h))}
            showsVerticalScrollIndicator={expanded}
            contentContainerStyle={{ paddingBottom: footerH + bottomPad }}>
            <View style={{ gap: 14 }} onLayout={(e) => setMainH(Math.round(e.nativeEvent.layout.height) + 6)}>
              {children}
              {!expanded && travel > 0 && (
                <View style={styles.moreHint} accessibilityElementsHidden>
                  <T
                    v="caption"
                    style={{
                      fontSize: 12,
                      textAlign: 'center',
                      color: variant === 'blue' ? 'rgba(255,255,255,0.85)' : undefined,
                    }}>
                    {hint ?? 'Puxe para cima ou toque na alça para ver mais'}
                  </T>
                </View>
              )}
            </View>
            {/* Pacote 48: com o painel fechado o "mais" fica invisível (antes aparecia
                pela metade no espaço da barra de navegação do celular) e surge ao puxar */}
            {more && (
              <Animated.View
                pointerEvents={expanded ? 'auto' : 'none'}
                style={{
                  gap: 12,
                  paddingTop: 18,
                  opacity: travel > 0 ? y.interpolate({ inputRange: [0, travel * 0.5, travel], outputRange: [1, 0.35, 0], extrapolate: 'clamp' }) : 1,
                }}>
                {more}
              </Animated.View>
            )}
          </ScrollView>
        </View>
      </Animated.View>
      {footer && (
        <View style={[styles.footer, { paddingBottom: bottomPad }]} onLayout={(e) => setFooterH(Math.round(e.nativeEvent.layout.height) - bottomPad)}>
          {/* rodapé quase opaco: o conteúdo que rola por baixo não atrapalha o botão */}
          <GlassLayer variant={variant} opacity={0.96} style={{ borderWidth: 0, borderTopWidth: 1 }} />
          {footer}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { position: 'absolute', left: 0, right: 0, bottom: 0, justifyContent: 'flex-end', overflow: 'hidden' },
  // fundo transparente: quem pinta é a camada de vidro (GlassLayer).
  // boxShadow em vez de elevation: no Android a elevation aparece por dentro de fundos translúcidos.
  sheet: {
    backgroundColor: 'transparent',
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 18,
    boxShadow: '0 -8px 28px rgba(6,16,58,0.22)',
  },
  glassTop: { borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, borderBottomWidth: 0 },
  footer: { position: 'absolute', left: 0, right: 0, bottom: 0, paddingHorizontal: 18, paddingTop: 10, gap: 10, zIndex: 2 },
  // área de arrastar maior que a alça visível (fácil de pegar com o dedo)
  handleArea: { alignItems: 'center', justifyContent: 'center', gap: 1, height: HANDLE, marginHorizontal: -18 },
  moreHint: { alignItems: 'center', paddingTop: 2 },
  handle: { width: 56, height: 6, borderRadius: 3, backgroundColor: colors.border },
});
