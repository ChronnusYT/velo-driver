import { router } from 'expo-router';
import { Pressable, ScrollView, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Button, Card, Icon, T, colors, fonts, radius } from '@/components/ui';
import { CARD_APP_NOTICE } from '@/lib/payment-card';

/**
 * Cadastrar cartão (crédito/débito) — tela pronta, sem funcionalidade
 * (Pacote 51). Os campos ficam DESATIVADOS de propósito: nenhum número
 * de cartão é digitado, enviado ou guardado. Quando houver CNPJ +
 * provedor, os campos viram o componente de tokenização do provedor
 * (ver lib/payment-card.ts).
 */
export default function Cartao() {
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }} edges={['top', 'bottom']}>
      <View style={styles.header}>
        <Pressable onPress={() => router.back()} accessibilityRole="button" accessibilityLabel="Voltar" style={styles.back}>
          <Icon name="arrow-back" size={26} color={colors.text} />
        </Pressable>
        <T style={styles.title}>Cartão no app</T>
      </View>
      <ScrollView contentContainerStyle={{ padding: 16, gap: 14, paddingBottom: 40 }}>
        <Card style={{ gap: 8, borderColor: colors.warning }}>
          <T v="h2">Em construção</T>
          <T v="caption" style={{ fontSize: 14, lineHeight: 20 }}>
            {CARD_APP_NOTICE}
          </T>
        </Card>

        <T v="strong">Cadastrar cartão de crédito ou débito</T>
        <View style={{ gap: 10, opacity: 0.55 }}>
          <TextInput editable={false} placeholder="Número do cartão" placeholderTextColor={colors.muted} style={styles.input} accessibilityLabel="Número do cartão (indisponível por enquanto)" />
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TextInput editable={false} placeholder="Validade (MM/AA)" placeholderTextColor={colors.muted} style={[styles.input, { flex: 1 }]} accessibilityLabel="Validade (indisponível por enquanto)" />
            <TextInput editable={false} placeholder="CVV" placeholderTextColor={colors.muted} style={[styles.input, { flex: 1 }]} accessibilityLabel="CVV (indisponível por enquanto)" />
          </View>
          <TextInput editable={false} placeholder="Nome impresso no cartão" placeholderTextColor={colors.muted} style={styles.input} accessibilityLabel="Nome impresso no cartão (indisponível por enquanto)" />
        </View>
        <Button title="Salvar cartão (em construção)" icon="card-outline" disabled onPress={() => {}} />
        <T v="caption" style={{ fontSize: 12, lineHeight: 17 }}>
          Quando ativar, o número do cartão não fica guardado na VELO: o provedor de pagamento troca o cartão por um
          código seguro e a VELO guarda só a bandeira e os 4 últimos dígitos. A cobrança será automática no fim da
          corrida, sem maquininha.
        </T>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 12, paddingTop: 6, paddingBottom: 10 },
  back: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  title: { fontFamily: fonts.bold, fontSize: 22, color: colors.text, flex: 1 },
  input: {
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    height: 52,
    fontFamily: fonts.medium,
    fontSize: 16,
    color: colors.muted,
    backgroundColor: colors.surface,
  },
});
