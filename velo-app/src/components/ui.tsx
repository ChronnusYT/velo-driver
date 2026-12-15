import Ionicons from '@expo/vector-icons/Ionicons';
import { Image } from 'expo-image';
import type { ComponentProps, ReactNode } from 'react';
import { createContext, useContext, useState } from 'react';
import {
  ActivityIndicator,
  Easing,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

/* ------------------------------------------------------------------ */
/* Identidade oficial VELO (Pacote 37): azul-marinho profundo + verde   */
/* vivo, tirados do vídeo de referência aprovado pelo Riccardo.         */
/*  - Verde #17D386: ação principal (botões, ficar online, aceitar).    */
/*    Texto sobre o verde é azul-marinho (contraste alto).              */
/*  - Azul-marinho #06103A / #020A2A: cartões escuros, destaques,       */
/*    pílula de ganhos, cartão de chamada.                              */
/*  - Verde #0B8A5C para texto sobre branco (contraste AA).             */
/*  - Âmbar para atenção (dinheiro, saldo a acertar, semáforo) e        */
/*    dourado só nas estrelas. Fonte: só Inter.                         */
/* Motion: fade 200ms, slide 300ms, máximo 400ms,                       */
/* easing cubic-bezier(.16,1,.3,1) — nunca linear.                      */
/* ------------------------------------------------------------------ */

export const colors = {
  bg: '#FFFFFF',
  surface: '#F5F7FB',
  surface2: '#ECF0F7',
  border: '#DFE4EE',
  text: '#0B1230', // quase preto azulado
  muted: '#5A6478',
  brand: '#0B8A5C', // verde VELO para texto/ícones sobre branco
  brandBright: '#17D386', // verde vivo da marca (preenchimentos e marcadores)
  cta: '#17D386', // ação principal (Pacote 37: verde no lugar do coral)
  ctaText: '#04103A', // texto sobre o verde
  coral: '#17D386', // nome antigo mantido por compatibilidade: = colors.cta
  navy: '#06103A', // azul-marinho da marca
  navyDeep: '#020A2A', // fundo mais escuro (telas e cartões de destaque)
  navyGlow: '#0B2B9C', // brilho azul (detalhes e gradientes)
  ink: '#06103A', // botões secundários fortes e textos de destaque escuros
  amber: '#F5A524', // atenção: dinheiro, saldo a acertar, semáforo amarelo
  star: '#FFB800', // estrelas de avaliação
  danger: '#C62F2F',
  dangerBright: '#FF6B6B', // vermelho legível sobre fundo escuro (timer, semáforo)
  dangerBg: '#FDECEC', // fundo de alerta de erro
  dangerDark: '#3A1212', // fundo escuro de pendência
  warning: '#8A5300',
  warningBg: '#FFF4DC', // fundo de alerta de aviso
  brandBg: '#E1F8EE', // fundo claro de confirmação / selo Pix
  brandDark: '#0B3B33', // verde escuro (selo Pix no cartão escuro)
  ctaBg: '#E1F8EE', // fundo claro do verde
  ctaDark: '#3D2A05', // âmbar escuro (selo Dinheiro no cartão escuro)
  darkCard: '#081440', // cartão escuro (chamada do motorista)
  darkSurface: '#13245A', // superfície escura (tags, botões sobre o mapa)
  darkPanel: '#0E1C4D', // painel escuro (bloco do passageiro na chamada)
  darkMuted: '#9DAAC8', // texto secundário sobre fundo escuro
  darkText: '#E8EEFF', // texto claro sobre fundo escuro
  car: '#06103A',
  // aliases usados pelo restante do app
  accent: '#0B8A5C',
  accentText: '#FFFFFF',
};

/* Motion oficial VELO: fade 200ms, slide/bottom sheet 300ms, teto 400ms. */
export const motion = { fade: 200, slide: 300, max: 400 } as const;
export const motionCss = 'cubic-bezier(.16,1,.3,1)';
export const motionEasing = Easing.bezier(0.16, 1, 0.3, 1);

export const fonts = {
  display: 'Inter_700Bold',
  displaySemi: 'Inter_600SemiBold',
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
};

export const radius = { sm: 10, md: 14, lg: 20, xl: 24 }; // Pacote 35: bottom sheets com 24px

export type IconName = ComponentProps<typeof Ionicons>['name'];

export function Icon({ name, size = 20, color = colors.text }: { name: IconName; size?: number; color?: string }) {
  return <Ionicons name={name} size={size} color={color} />;
}

/* ------------------- Fundo azul VELO (Pacote 38) -------------------- */

/** Cor de base do fundo azul (aparece enquanto a imagem carrega). */
export const navyBase = '#10182A';
const NAVY_BG = require('../../assets/images/fundo-velo.jpg');

/**
 * Dentro de uma tela azul (Screen variant="navy") os textos <T> ficam claros
 * sozinhos. Card e Sheet voltam para o padrão (fundo branco, texto escuro).
 */
const OnNavy = createContext(false);

/** Fundo azul-marinho com linhas de rota brancas. Ocupa todo o espaço do pai. */
export function NavyBackdrop() {
  return (
    <Image
      source={NAVY_BG}
      style={StyleSheet.absoluteFill}
      contentFit="cover"
      contentPosition="top"
      accessible={false}
      pointerEvents="none"
    />
  );
}

/* ---------------------------- Texto -------------------------------- */

type TVariant = 'display' | 'title' | 'h2' | 'body' | 'strong' | 'caption' | 'overline' | 'money';

const tStyles: Record<TVariant, TextStyle> = {
  display: { fontFamily: fonts.display, fontSize: 28, lineHeight: 34, color: colors.text, letterSpacing: -0.6 },
  title: { fontFamily: fonts.display, fontSize: 21, lineHeight: 27, color: colors.text, letterSpacing: -0.4 },
  h2: { fontFamily: fonts.displaySemi, fontSize: 17, lineHeight: 22, color: colors.text },
  body: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 21, color: colors.text },
  strong: { fontFamily: fonts.semibold, fontSize: 15, lineHeight: 21, color: colors.text },
  caption: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 18, color: colors.muted },
  overline: { fontFamily: fonts.semibold, fontSize: 11, lineHeight: 14, color: colors.muted, letterSpacing: 1.2 },
  money: { fontFamily: fonts.display, fontSize: 26, lineHeight: 30, color: colors.text, letterSpacing: -0.5, fontVariant: ['tabular-nums'] },
};

export function T({
  v = 'body',
  style,
  children,
  numberOfLines,
}: {
  v?: TVariant;
  style?: StyleProp<TextStyle>;
  children: ReactNode;
  numberOfLines?: number;
}) {
  const navy = useContext(OnNavy);
  const auto = navy ? { color: v === 'caption' || v === 'overline' ? colors.darkMuted : '#FFFFFF' } : null;
  return (
    <Text style={[tStyles[v], auto, style]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}

// atalhos usados em várias telas
export const Title = ({ children }: { children: ReactNode }) => <T v="title">{children}</T>;
export const Label = ({ children }: { children: ReactNode }) => (
  <T v="strong" style={{ fontSize: 14, marginBottom: 6, marginTop: 14 }}>
    {children}
  </T>
);
export const Muted = ({ children, style }: { children: ReactNode; style?: StyleProp<TextStyle> }) => (
  <T v="caption" style={style}>
    {children}
  </T>
);

/* --------------------------- Layout -------------------------------- */

export function Screen({
  children,
  style,
  edges = ['top', 'bottom'],
  variant = 'light',
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  edges?: ('top' | 'bottom' | 'left' | 'right')[];
  /** 'navy' = fundo azul VELO com detalhes brancos (telas de entrada). */
  variant?: 'light' | 'navy';
}) {
  if (variant === 'navy') {
    return (
      <View style={{ flex: 1, backgroundColor: navyBase }}>
        <NavyBackdrop />
        <SafeAreaView edges={edges} style={[{ flex: 1 }, style]}>
          <OnNavy.Provider value>{children}</OnNavy.Provider>
        </SafeAreaView>
      </View>
    );
  }
  return (
    <SafeAreaView edges={edges} style={[{ flex: 1, backgroundColor: colors.bg }, style]}>
      {children}
    </SafeAreaView>
  );
}

export function Row({ children, style, gap = 8 }: { children: ReactNode; style?: StyleProp<ViewStyle>; gap?: number }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap }, style]}>{children}</View>;
}

export function Card({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <View style={[styles.card, style]}>
      <OnNavy.Provider value={false}>{children}</OnNavy.Provider>
    </View>
  );
}

/** Painel inferior sobre o mapa, com alça. */
export function Sheet({ children, style }: { children: ReactNode; style?: StyleProp<ViewStyle> }) {
  return (
    <SafeAreaView edges={['bottom']} style={[styles.sheet, style]}>
      <View style={styles.handle} />
      {children}
    </SafeAreaView>
  );
}

export function Divider() {
  return <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 4 }} />;
}

/* --------------------------- Logo ---------------------------------- */

const LOGO_FULL = require('../../assets/images/logo-full-dark.png');
const LOGO_MARK = require('../../assets/images/logo-mark.png');
const LOGO_FULL_LIGHT = require('../../assets/images/logo-full.png'); // letras brancas, para o fundo azul

export function Logo({ height = 40, mark = false, light = false }: { height?: number; mark?: boolean; light?: boolean }) {
  const ratio = mark ? 438 / 458 : 1524 / 458;
  return (
    <Image
      source={mark ? LOGO_MARK : light ? LOGO_FULL_LIGHT : LOGO_FULL}
      style={{ height, width: height * ratio }}
      contentFit="contain"
      accessibilityLabel="VELO"
    />
  );
}

/* --------------------------- Botões -------------------------------- */

type ButtonVariant = 'primary' | 'brand' | 'secondary' | 'danger' | 'ghost';

const btnColors: Record<ButtonVariant, { bg: string; fg: string; border?: string }> = {
  primary: { bg: colors.cta, fg: colors.ctaText },
  brand: { bg: colors.brand, fg: '#FFFFFF' },
  secondary: { bg: colors.bg, fg: colors.text, border: colors.border },
  danger: { bg: 'transparent', fg: colors.danger, border: colors.danger },
  ghost: { bg: 'transparent', fg: colors.muted },
};

export function Button({
  title,
  onPress,
  loading,
  disabled,
  variant = 'primary',
  icon,
  size = 'lg',
  style,
}: {
  title: string;
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
  variant?: ButtonVariant;
  icon?: IconName;
  size?: 'md' | 'lg';
  style?: StyleProp<ViewStyle>;
}) {
  const c = btnColors[variant];
  const off = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: !!off, busy: !!loading }}
      onPress={onPress}
      disabled={off}
      style={({ pressed }) => [
        styles.button,
        size === 'md' && { minHeight: 42, paddingHorizontal: 12 },
        { backgroundColor: c.bg, borderColor: c.border ?? 'transparent', borderWidth: c.border ? 1 : 0 },
        { opacity: off ? 0.45 : pressed ? 0.85 : 1, transform: [{ scale: pressed ? 0.98 : 1 }] },
        style,
      ]}>
      {loading ? (
        <ActivityIndicator color={c.fg} />
      ) : (
        <Row gap={8}>
          {icon && <Icon name={icon} size={20} color={c.fg} />}
          <Text style={[styles.buttonText, { color: c.fg }, size === 'md' && { fontSize: 14.5 }]}>{title}</Text>
        </Row>
      )}
    </Pressable>
  );
}

/** Botão redondo com ícone (flutua sobre o mapa). */
export function IconButton({
  icon,
  onPress,
  label,
  tone = 'surface',
  size = 46,
}: {
  icon: IconName;
  onPress: () => void;
  label: string;
  tone?: 'surface' | 'brand' | 'cta';
  size?: number;
}) {
  const bg = tone === 'brand' ? colors.brand : tone === 'cta' ? colors.cta : colors.surface;
  const fg = tone === 'surface' ? colors.text : tone === 'brand' ? '#FFFFFF' : colors.ctaText;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.iconButton,
        { width: size, height: size, borderRadius: size / 2, backgroundColor: bg, opacity: pressed ? 0.8 : 1 },
      ]}>
      <Icon name={icon} size={size * 0.45} color={fg} />
    </Pressable>
  );
}

/* --------------------------- Campos -------------------------------- */

export function Input({
  label,
  icon,
  secure,
  style,
  ...props
}: TextInputProps & { label?: string; icon?: IconName; secure?: boolean }) {
  const [focused, setFocused] = useState(false);
  const [hidden, setHidden] = useState(true);
  return (
    <View style={{ gap: 6 }}>
      {label && <T v="strong" style={{ fontSize: 14 }}>{label}</T>}
      <View style={[styles.inputBox, focused && { borderColor: colors.brand }]}>
        {icon && <Icon name={icon} size={19} color={focused ? colors.brand : colors.muted} />}
        <TextInput
          placeholderTextColor={colors.muted}
          accessibilityLabel={label ?? props.placeholder}
          secureTextEntry={secure && hidden}
          {...props}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[styles.input, style]}
        />
        {secure && (
          <Pressable
            onPress={() => setHidden(!hidden)}
            hitSlop={10}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Mostrar senha' : 'Esconder senha'}>
            <Icon name={hidden ? 'eye-outline' : 'eye-off-outline'} size={20} color={colors.muted} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

/** Opções lado a lado (ex.: Pix / Dinheiro, Passageiro / Motorista). */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string; icon?: IconName }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={styles.segmented} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.key)}
            style={[styles.segment, on && { backgroundColor: colors.surface2, borderColor: colors.brand }]}>
            <Row gap={6} style={{ justifyContent: 'center' }}>
              {o.icon && <Icon name={o.icon} size={18} color={on ? colors.brand : colors.muted} />}
              <Text style={[styles.segmentText, on && { color: colors.text }]}>{o.label}</Text>
            </Row>
          </Pressable>
        );
      })}
    </View>
  );
}

export function ChoiceGrid<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string; icon: IconName; swatch: string; hint: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={styles.choiceGrid} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            onPress={() => onChange(o.key)}
            style={[styles.choiceCell, on && { borderColor: colors.brand, backgroundColor: colors.brandBg }]}>
            <View style={[styles.choiceSwatch, { backgroundColor: o.swatch }]} />
            <Row gap={6} style={{ justifyContent: 'center' }}>
              <Icon name={o.icon} size={18} color={on ? colors.brand : colors.muted} />
              <Text style={[styles.choiceLabel, on && { color: colors.text }]}>{o.label}</Text>
            </Row>
            <Text style={styles.choiceHint}>{o.hint}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Chip({ label, active, onPress }: { label: string; active: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[styles.chip, active && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
      <Text style={[styles.chipText, active && { color: '#FFFFFF' }]}>{label}</Text>
    </Pressable>
  );
}

export function Checkbox({ checked, onChange, children }: { checked: boolean; onChange: (v: boolean) => void; children: ReactNode }) {
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={() => onChange(!checked)}
      style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
      <View style={[styles.checkbox, checked && { backgroundColor: colors.brand, borderColor: colors.brand }]}>
        {checked && <Icon name="checkmark" size={16} color="#FFFFFF" />}
      </View>
      <View style={{ flex: 1 }}>{children}</View>
    </Pressable>
  );
}

/* ------------------------ Selos e avatar --------------------------- */

type Tone = 'brand' | 'cta' | 'danger' | 'warning' | 'neutral' | 'info';
const toneColors: Record<Tone, { bg: string; fg: string }> = {
  brand: { bg: colors.brandBg, fg: colors.brand },
  cta: { bg: colors.ctaBg, fg: colors.brand },
  danger: { bg: colors.dangerBg, fg: colors.danger },
  warning: { bg: colors.warningBg, fg: colors.warning },
  info: { bg: '#E6ECFF', fg: colors.navyGlow },
  neutral: { bg: colors.surface2, fg: colors.muted },
};

export function Badge({ label, tone = 'neutral', icon }: { label: string; tone?: Tone; icon?: IconName }) {
  const c = toneColors[tone];
  return (
    <View style={[styles.badge, { backgroundColor: c.bg }]}>
      {icon && <Icon name={icon} size={13} color={c.fg} />}
      <Text style={[styles.badgeText, { color: c.fg }]}>{label}</Text>
    </View>
  );
}

export function Avatar({ name, size = 48 }: { name?: string | null; size?: number }) {
  const initials =
    (name ?? '?')
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || '?';
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: size / 2,
        backgroundColor: colors.surface2,
        borderWidth: 2,
        borderColor: colors.brand,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Text style={{ fontFamily: fonts.display, color: colors.text, fontSize: size * 0.36 }}>{initials}</Text>
    </View>
  );
}

/** Placa no estilo Mercosul. */
export function Plate({ plate }: { plate: string }) {
  return (
    <View style={styles.plate} accessibilityLabel={`Placa ${plate.split('').join(' ')}`}>
      <View style={styles.plateTop} />
      <Text style={styles.plateText}>{plate}</Text>
    </View>
  );
}

/** Origem → destino com bolinha verde e quadrado amarelo. */
export function Route({ from, to }: { from: string; to: string }) {
  return (
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <View style={{ alignItems: 'center', paddingTop: 5 }}>
        <View style={[styles.dot, { backgroundColor: colors.brandBright }]} />
        <View style={{ width: 2, flex: 1, minHeight: 16, backgroundColor: colors.border, marginVertical: 3 }} />
        <View style={[styles.dot, { backgroundColor: colors.ink, borderRadius: 2 }]} />
      </View>
      <View style={{ flex: 1, gap: 12 }}>
        <T v="body" numberOfLines={1}>{from}</T>
        <T v="strong" numberOfLines={1}>{to}</T>
      </View>
    </View>
  );
}

/** Etapas da corrida: Procurando → Confirmado → A caminho → Em viagem. */
export function RideSteps({ status }: { status: string }) {
  const steps = ['requested', 'accepted', 'arriving', 'in_progress'];
  const idx = Math.max(0, steps.indexOf(status));
  return (
    <View style={{ flexDirection: 'row', gap: 4 }} accessibilityLabel={`Etapa ${idx + 1} de 4`}>
      {steps.map((s, i) => (
        <View
          key={s}
          style={{ flex: 1, height: 4, borderRadius: 2, backgroundColor: i <= idx ? colors.brand : colors.border }}
        />
      ))}
    </View>
  );
}

export function Loading() {
  return (
    <View style={{ flex: 1, backgroundColor: navyBase, alignItems: 'center', justifyContent: 'center', gap: 24 }}>
      <NavyBackdrop />
      <Logo height={56} light />
      <ActivityIndicator color={colors.cta} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: 18,
    paddingTop: 10,
    paddingBottom: 12,
    marginTop: -radius.xl,
    gap: 14,
    shadowColor: '#000',
    shadowOpacity: 0.35,
    shadowRadius: 18,
    shadowOffset: { width: 0, height: -6 },
    elevation: 16,
  },
  handle: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: colors.border, marginBottom: 2 },
  button: {
    minHeight: 50, // Pacote 40: 50px (antes 54) — mais proporcional
    borderRadius: radius.md,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  buttonText: { fontFamily: fonts.bold, fontSize: 15.5 },
  iconButton: {
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    shadowColor: '#000',
    shadowOpacity: 0.3,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 3 },
    elevation: 6,
  },
  inputBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    paddingHorizontal: 14,
    minHeight: 54,
  },
  input: { flex: 1, color: colors.text, fontFamily: fonts.medium, fontSize: 16, paddingVertical: 12 },
  segmented: { flexDirection: 'row', gap: 8 },
  segment: {
    flex: 1,
    minHeight: 48,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    justifyContent: 'center',
  },
  segmentText: { fontFamily: fonts.semibold, fontSize: 15, color: colors.muted },
  choiceGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingHorizontal: 16, paddingBottom: 12 },
  choiceCell: {
    flexBasis: '46%', // 2 por linha: cabe "Automático" sem cortar
    flexGrow: 1,
    borderRadius: radius.md,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: 12,
    alignItems: 'center',
    gap: 6,
  },
  choiceSwatch: { width: '100%', height: 40, borderRadius: 8, borderWidth: 1, borderColor: colors.border },
  choiceLabel: { fontFamily: fonts.semibold, fontSize: 14, color: colors.muted, textAlign: 'center' },
  choiceHint: { fontFamily: fonts.regular, fontSize: 11, color: colors.muted, textAlign: 'center' },
  chip: {
    borderRadius: 999,
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipText: { fontFamily: fonts.semibold, color: colors.text },
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999, alignSelf: 'flex-start' },
  badgeText: { fontFamily: fonts.bold, fontSize: 12 },
  // (não é o azul-marinho antigo da marca).
  // Placa Mercosul: a faixa azul é a cor real da placa, exceção intencional
  // (não é o azul-marinho antigo da marca).
  plate: { backgroundColor: '#F4F6FA', borderRadius: 6, overflow: 'hidden', borderWidth: 1.5, borderColor: '#1C2B4A', minWidth: 96 },
  plateTop: { height: 6, backgroundColor: '#1E4FB4' },
  plateText: { fontFamily: fonts.display, fontSize: 17, letterSpacing: 1.5, color: '#0B1426', textAlign: 'center', paddingHorizontal: 8, paddingVertical: 2 },
  dot: { width: 11, height: 11, borderRadius: 6 },
});
