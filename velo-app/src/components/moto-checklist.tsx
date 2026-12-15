import { useState } from 'react';
import { Modal, Pressable, StyleSheet, View } from 'react-native';

import { Button, Icon, Row, T, colors, fonts, radius, type IconName } from './ui';

/**
 * Checklist de segurança da moto (Pacote 42 / Velo 40).
 * Antes de ficar online em modo moto, o motorista marca cada item. O botão
 * só libera com os três marcados; o banco também confere (CHECKLIST_MOTO).
 * Depois dele vem a selfie do dia, como para todos os motoristas.
 */
const ITEMS: { key: 'helmet' | 'pants' | 'shoes'; icon: IconName; title: string; hint: string }[] = [
  { key: 'helmet', icon: 'shield-checkmark-outline', title: 'Capacete', hint: 'Afivelado, com viseira, e capacete extra para o passageiro' },
  { key: 'pants', icon: 'body-outline', title: 'Calça comprida', hint: 'Nada de bermuda ou short' },
  { key: 'shoes', icon: 'footsteps-outline', title: 'Sapato fechado ou bota', hint: 'Nada de chinelo ou sandália' },
];

export function MotoChecklist({
  visible,
  busy,
  onConfirm,
  onClose,
}: {
  visible: boolean;
  busy: boolean;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const [on, setOn] = useState({ helmet: false, pants: false, shoes: false });
  const all = on.helmet && on.pants && on.shoes;
  const count = Number(on.helmet) + Number(on.pants) + Number(on.shoes);

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={() => !busy && onClose()} accessibilityLabel="Fechar">
        <Pressable style={styles.sheet} onPress={() => {}}>
          <View style={styles.grab} />
          <Row gap={12}>
            <View style={styles.badge}>
              <Icon name="bicycle" size={22} color="#FFFFFF" />
            </View>
            <View style={{ flex: 1 }}>
              <T v="h2">Segurança antes de rodar</T>
              <T v="caption" style={{ fontSize: 12.5 }}>
                Confirme cada item para ficar online de moto hoje.
              </T>
            </View>
          </Row>

          <View style={styles.list}>
            {ITEMS.map((it, i) => {
              const checked = on[it.key];
              return (
                <Pressable
                  key={it.key}
                  onPress={() => setOn((s) => ({ ...s, [it.key]: !s[it.key] }))}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked }}
                  accessibilityLabel={`${it.title}. ${it.hint}`}
                  style={({ pressed }) => [styles.row, i > 0 && styles.sep, checked && styles.rowOn, pressed && { opacity: 0.8 }]}>
                  <Icon name={it.icon} size={22} color={checked ? colors.brand : colors.text} />
                  <View style={{ flex: 1 }}>
                    <T style={{ fontFamily: fonts.semibold, fontSize: 15 }}>{it.title}</T>
                    <T v="caption" style={{ fontSize: 12 }}>
                      {it.hint}
                    </T>
                  </View>
                  <View style={[styles.box, checked && styles.boxOn]}>{checked && <Icon name="checkmark" size={16} color="#FFFFFF" />}</View>
                </Pressable>
              );
            })}
          </View>

          <Row gap={8} style={styles.next}>
            <Icon name="camera-outline" size={18} color={colors.muted} />
            <T v="caption" style={{ flex: 1, fontSize: 12.5 }}>
              Depois vem a selfie do dia, para confirmar que é você pilotando.
            </T>
          </Row>

          <Button
            title={all ? 'Confirmar e ficar online' : `Marque os itens (${count} de 3)`}
            icon={all ? 'checkmark-circle' : undefined}
            onPress={onConfirm}
            disabled={!all}
            loading={busy}
          />
          <Button title="Agora não" variant="ghost" onPress={onClose} disabled={busy} />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(6,16,58,0.5)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.xl, borderTopRightRadius: radius.xl, padding: 18, paddingBottom: 30, gap: 14 },
  grab: { alignSelf: 'center', width: 40, height: 5, borderRadius: 3, backgroundColor: '#DDE2EC' },
  badge: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center' },
  list: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, overflow: 'hidden' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 12, minHeight: 62 },
  rowOn: { backgroundColor: colors.brandBg },
  sep: { borderTopWidth: 1, borderTopColor: colors.border },
  box: { width: 26, height: 26, borderRadius: 7, borderWidth: 2, borderColor: '#C3C9D6', alignItems: 'center', justifyContent: 'center' },
  boxOn: { backgroundColor: colors.brand, borderColor: colors.brand },
  next: { backgroundColor: colors.surface, borderRadius: radius.md, padding: 10 },
});
