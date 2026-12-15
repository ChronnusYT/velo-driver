import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';

/**
 * Aparência "Liquid Glass" (Pacote 39).
 *
 * - iPhone com iOS 26: usa o vidro nativo da Apple (expo-glass-effect).
 * - Android e iPhones antigos: imitação feita só com estilo (sem módulo nativo
 *   novo, então chega por atualização automática): fundo branco translúcido
 *   (o mapa aparece levemente por trás), brilho no topo, borda clara e um
 *   reflexo bem suave nas cores da VELO. Não há desfoque real no Android.
 */

type GlassModule = typeof import('expo-glass-effect');
let glass: GlassModule | null = null;
let nativeGlass = false;
if (Platform.OS === 'ios') {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    glass = require('expo-glass-effect') as GlassModule;
    nativeGlass = glass.isLiquidGlassAvailable();
  } catch {
    nativeGlass = false;
  }
}

/** Reflexo do vidro: luz forte no topo que some até o meio + leve tom verde/azul. */
const SHEEN =
  'linear-gradient(180deg, rgba(255,255,255,0.85) 0%, rgba(255,255,255,0.25) 22%, rgba(255,255,255,0) 50%), ' +
  'linear-gradient(135deg, rgba(23,211,134,0.07) 0%, rgba(255,255,255,0) 45%, rgba(11,43,156,0.07) 100%)';

/**
 * Camada de vidro que preenche o pai (coloque como primeiro filho, com o pai
 * transparente). `opacity` controla o quanto o mapa aparece por trás.
 */
export function GlassLayer({
  style,
  opacity = 0.86,
}: {
  style?: StyleProp<ViewStyle>;
  /** 0 = transparente, 1 = branco sólido */
  opacity?: number;
}) {
  if (nativeGlass && glass) {
    const { GlassView } = glass;
    return (
      <GlassView
        pointerEvents="none"
        glassEffectStyle="regular"
        tintColor="rgba(255,255,255,0.35)"
        style={[StyleSheet.absoluteFill, { overflow: 'hidden' }, style]}
      />
    );
  }
  return (
    <View
      pointerEvents="none"
      style={[
        StyleSheet.absoluteFill,
        {
          overflow: 'hidden',
          backgroundColor: `rgba(250,252,255,${opacity})`,
          backgroundImage: SHEEN,
          borderWidth: 1,
          borderColor: 'rgba(255,255,255,0.9)',
          boxShadow: 'inset 0 1.5px 0 rgba(255,255,255,0.95), inset 0 -1px 0 rgba(6,16,58,0.06)',
        },
        style,
      ]}
    />
  );
}

/** Botão redondo de vidro claro (menu, configuração) sobre o mapa. */
export const glassCircle: ViewStyle = {
  width: 48,
  height: 48,
  borderRadius: 24,
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'rgba(250,252,255,0.72)',
  backgroundImage: SHEEN,
  borderWidth: 1,
  borderColor: 'rgba(255,255,255,0.95)',
  boxShadow: '0 4px 14px rgba(6,16,58,0.20), inset 0 1.5px 0 rgba(255,255,255,0.95)',
};

/** Botão redondo de vidro escuro (ex.: reportar no mapa). */
export const glassCircleDark: ViewStyle = {
  width: 48,
  height: 48,
  borderRadius: 24,
  alignItems: 'center',
  justifyContent: 'center',
  backgroundColor: 'rgba(20,26,48,0.72)',
  backgroundImage:
    'linear-gradient(180deg, rgba(255,255,255,0.22) 0%, rgba(255,255,255,0) 50%)',
  borderWidth: 1,
  borderColor: 'rgba(255,255,255,0.22)',
  boxShadow: '0 4px 14px rgba(0,0,0,0.25), inset 0 1px 0 rgba(255,255,255,0.25)',
};
