import { StyleSheet, View } from 'react-native';

import { Icon, Row, T, colors, fonts, radius } from './ui';

const ITEMS: { icon: 'phone-portrait-outline' | 'wallet-outline' | 'key-outline' | 'bag-handle-outline'; label: string }[] = [
  { icon: 'phone-portrait-outline', label: 'Celular' },
  { icon: 'wallet-outline', label: 'Carteira' },
  { icon: 'key-outline', label: 'Chaves' },
  { icon: 'bag-handle-outline', label: 'Sacolas' },
];

/** Lembrete para o passageiro não esquecer nada no carro. */
export function BelongingsReminder({ compact = false }: { compact?: boolean }) {
  return (
    <View style={styles.box} accessibilityRole="alert" accessibilityLabel="Confira seus pertences: celular, carteira, documentos, chaves e sacolas">
      <Row gap={8}>
        <Icon name="alert-circle" size={20} color="#7A5B00" />
        <T style={styles.title}>{compact ? 'Confira se não esqueceu nada no carro' : 'Chegando! Confira seus pertences antes de descer'}</T>
      </Row>
      <Row gap={8} style={{ justifyContent: 'space-between' }}>
        {ITEMS.map((i) => (
          <View key={i.label} style={styles.item}>
            <Icon name={i.icon} size={22} color={colors.text} />
            <T style={{ fontSize: 12, fontFamily: fonts.medium }}>{i.label}</T>
          </View>
        ))}
      </Row>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: '#FFF4BF', borderRadius: radius.md, padding: 12, gap: 10 },
  title: { flex: 1, fontFamily: fonts.semibold, fontSize: 14, color: '#5A4300' },
  item: { flex: 1, alignItems: 'center', gap: 4, backgroundColor: 'rgba(255,255,255,0.7)', borderRadius: 10, paddingVertical: 8 },
});
