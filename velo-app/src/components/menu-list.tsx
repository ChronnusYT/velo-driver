import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { Icon, T, colors, fonts, radius, type IconName } from './ui';

/** Bloco de opções com título, no estilo dos menus de Uber/99. */
export function MenuSection({ title, children, footer }: { title?: string; children: ReactNode; footer?: string }) {
  return (
    <View style={{ gap: 6 }}>
      {title && (
        <T v="overline" style={{ paddingHorizontal: 6 }}>
          {title.toUpperCase()}
        </T>
      )}
      <View style={styles.box}>{children}</View>
      {footer && (
        <T v="caption" style={{ paddingHorizontal: 4, fontSize: 12 }}>
          {footer}
        </T>
      )}
    </View>
  );
}

/** Uma linha tocável: ícone, título, detalhe e seta. */
export function MenuRow({
  icon,
  title,
  subtitle,
  right,
  onPress,
  danger,
  last,
}: {
  icon: IconName;
  title: string;
  subtitle?: string | null;
  right?: ReactNode;
  onPress?: () => void;
  danger?: boolean;
  last?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={!onPress}
      hitSlop={4}
      accessibilityRole={onPress ? 'button' : undefined}
      accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
      style={({ pressed }) => [styles.row, !last && styles.sep, pressed && onPress ? { backgroundColor: colors.surface2 } : null]}>
      <View style={[styles.icon, danger && { backgroundColor: colors.dangerBg }]}>
        <Icon name={icon} size={18} color={danger ? colors.danger : colors.text} />
      </View>
      <View style={{ flex: 1 }}>
        <T style={[styles.title, danger && { color: colors.danger }]}>{title}</T>
        {subtitle ? (
          <T v="caption" numberOfLines={2} style={{ fontSize: 12.5, lineHeight: 17, marginTop: 1 }}>
            {subtitle}
          </T>
        ) : null}
      </View>
      {right ? (
        <View pointerEvents="none">{right}</View>
      ) : null}
      {onPress && !danger && (
        <View pointerEvents="none" style={styles.chevron}>
          <Icon name="chevron-forward" size={18} color={colors.muted} />
        </View>
      )}
    </Pressable>
  );
}

/** Linha com chave liga/desliga. */
export function ToggleRow({
  icon,
  title,
  subtitle,
  value,
  onChange,
  last,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  value: boolean;
  onChange: (v: boolean) => void;
  last?: boolean;
}) {
  return (
    <View style={[styles.row, !last && styles.sep]}>
      <View style={styles.icon}>
        <Icon name={icon} size={18} color={colors.text} />
      </View>
      <View style={{ flex: 1 }}>
        <T style={styles.title}>{title}</T>
        {subtitle && (
          <T v="caption" style={{ fontSize: 13 }}>
            {subtitle}
          </T>
        )}
      </View>
      <Switch
        value={value}
        onValueChange={onChange}
        accessibilityLabel={title}
        trackColor={{ false: colors.border, true: colors.brand }}
        thumbColor="#FFFFFF"
      />
    </View>
  );
}

/** Opções lado a lado (ex.: tipo de mapa), com prévia de cor. */
export function ChoiceGrid<K extends string>({
  options,
  value,
  onChange,
}: {
  options: { key: K; label: string; icon: IconName; swatch?: string; hint?: string }[];
  value: K;
  onChange: (k: K) => void;
}) {
  return (
    <View style={styles.grid} accessibilityRole="radiogroup">
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            accessibilityRole="radio"
            accessibilityState={{ selected: on }}
            accessibilityLabel={o.hint ? `${o.label}. ${o.hint}` : o.label}
            style={[styles.choice, on && styles.choiceOn]}>
            <View style={[styles.swatch, { backgroundColor: o.swatch ?? colors.surface2 }]}>
              <Icon name={o.icon} size={22} color={o.swatch && o.swatch !== '#FFFFFF' && o.swatch !== '#EEF2F5' && o.swatch !== '#8FA0C2' ? '#FFFFFF' : colors.text} />
            </View>
            <T style={[styles.title, { fontSize: 14 }]}>{o.label}</T>
            {o.hint && (
              <T v="caption" style={{ fontSize: 11, textAlign: 'center' }} numberOfLines={2}>
                {o.hint}
              </T>
            )}
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 60 },
  chevron: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  sep: { borderBottomWidth: 1, borderBottomColor: colors.border },
  icon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 12 },
  choice: {
    flexBasis: '47%',
    flexGrow: 1,
    alignItems: 'center',
    gap: 6,
    padding: 12,
    borderRadius: radius.md,
    borderWidth: 2,
    borderColor: colors.border,
  },
  choiceOn: { borderColor: colors.ink, backgroundColor: colors.surface },
  swatch: { width: 48, height: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border },
});
