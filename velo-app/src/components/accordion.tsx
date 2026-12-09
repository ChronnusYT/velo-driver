import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';

import { Icon, T, colors, fonts, radius, type IconName } from './ui';

/**
 * Grupo retrátil (accordion) das telas de Configuração.
 * Cabeçalho sempre visível (ícone, título, resumo e seta); o conteúdo abre
 * e fecha com um toque. O ícone fica coral quando o grupo está aberto.
 */
export function AccordionGroup({
  icon,
  title,
  subtitle,
  children,
  defaultOpen = false,
}: {
  icon: IconName;
  title: string;
  subtitle?: string;
  children: ReactNode;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <View style={styles.box}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        accessibilityLabel={subtitle ? `${title}. ${subtitle}` : title}
        style={({ pressed }) => [styles.header, pressed && { backgroundColor: colors.surface }]}>
        <View style={[styles.icon, open && { backgroundColor: '#FFE9E3' }]}>
          <Icon name={icon} size={20} color={open ? colors.coral : colors.text} />
        </View>
        <View style={{ flex: 1 }}>
          <T style={styles.title}>{title}</T>
          {subtitle ? (
            <T v="caption" numberOfLines={2} style={{ fontSize: 13 }}>
              {subtitle}
            </T>
          ) : null}
        </View>
        <Icon name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {open && <View style={styles.body}>{children}</View>}
    </View>
  );
}

/** Rótulo pequeno de subseção dentro de um grupo aberto (ex.: "Voz", "Mapa"). */
export function GroupLabel({ children }: { children: string }) {
  return (
    <T v="overline" style={{ paddingHorizontal: 16, paddingTop: 14 }}>
      {children}
    </T>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 60 },
  icon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.semibold, fontSize: 15, color: colors.text },
  body: { borderTopWidth: 1, borderTopColor: colors.border },
});
