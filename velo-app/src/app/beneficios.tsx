import { ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Icon, Row, T, colors, radius } from '@/components/ui';
import { useAuth } from '@/lib/auth';

/**
 * Velo Benefícios — EM CONSTRUÇÃO.
 * Motorista e passageiro terão benefícios diferentes; as regras ainda serão definidas.
 */
export default function Beneficios() {
  const isDriver = useAuth().profile?.role === 'driver';
  return (
    <ScrollView style={{ backgroundColor: colors.surface }} contentContainerStyle={{ padding: 16, gap: 18, paddingBottom: 40 }}>
      <View style={styles.hero}>
        <View style={styles.icon}>
          <Icon name="gift-outline" size={34} color={colors.brand} />
        </View>
        <Badge label="Em construção" tone="warning" />
        <T v="title" style={{ textAlign: 'center' }}>
          Velo Benefícios
        </T>
        <T v="caption" style={{ textAlign: 'center', fontSize: 15 }}>
          {isDriver
            ? 'Vantagens pensadas para quem dirige com a VELO. Estamos preparando tudo e logo você vai poder aproveitar.'
            : 'Vantagens para quem viaja com a VELO. Estamos preparando tudo e logo você vai poder aproveitar.'}
        </T>
      </View>
      <Row gap={10} style={styles.note}>
        <Icon name="notifications-outline" size={20} color={colors.text} />
        <T v="caption" style={{ flex: 1 }}>
          Avisamos pelo app quando os benefícios estiverem liberados.
        </T>
      </Row>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 24, gap: 12, alignItems: 'center' },
  icon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  note: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, alignItems: 'center' },
});
