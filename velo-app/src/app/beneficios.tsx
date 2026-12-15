import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { Badge, Icon, Row, T, colors, radius, type IconName } from '@/components/ui';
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
      {isDriver ? (
        <View style={styles.list}>
          <T v="overline" style={{ paddingHorizontal: 4 }}>
            EM CONSTRUÇÃO
          </T>
          <Item
            icon="speedometer-outline"
            title="Taxímetro Giro-Back"
            text="Bônus contado durante a corrida, por km e por minuto com o passageiro a bordo. Volta depois do piloto."
          />
          <Item icon="pricetags-outline" title="Mais vantagens para motoristas" text="Estamos preparando parcerias. Avisamos pelo app." />
        </View>
      ) : (
        <View style={styles.list}>
          <T v="overline" style={{ paddingHorizontal: 4 }}>
            JÁ DISPONÍVEL
          </T>
          <Pressable onPress={() => router.push('/velocash')} accessibilityRole="button">
            <Item icon="logo-bitcoin" title="Velo Coin" text="Ganhe pontos em cada corrida e use para pagar as próximas." ready />
          </Pressable>
          <T v="overline" style={{ paddingHorizontal: 4, marginTop: 8 }}>
            EM CONSTRUÇÃO
          </T>
          <Item icon="pricetags-outline" title="Mais vantagens para passageiros" text="Estamos preparando novidades. Avisamos pelo app." />
        </View>
      )}
      <Row gap={10} style={styles.note}>
        <Icon name="notifications-outline" size={20} color={colors.text} />
        <T v="caption" style={{ flex: 1 }}>
          Avisamos pelo app quando os benefícios estiverem liberados.
        </T>
      </Row>
    </ScrollView>
  );
}

function Item({ icon, title, text, ready }: { icon: IconName; title: string; text: string; ready?: boolean }) {
  return (
    <Row gap={12} style={styles.item}>
      <View style={styles.itemIcon}>
        <Icon name={icon} size={22} color={ready ? colors.brand : colors.muted} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Row gap={8} style={{ flexWrap: 'wrap' }}>
          <T v="strong">{title}</T>
          <Badge label={ready ? 'Disponível' : 'Em construção'} tone={ready ? 'brand' : 'warning'} />
        </Row>
        <T v="caption">{text}</T>
      </View>
    </Row>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  item: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, alignItems: 'flex-start' },
  itemIcon: { width: 42, height: 42, borderRadius: 12, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  hero: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 24, gap: 12, alignItems: 'center' },
  icon: { width: 72, height: 72, borderRadius: 36, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center' },
  note: { backgroundColor: colors.bg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 14, alignItems: 'center' },
});
